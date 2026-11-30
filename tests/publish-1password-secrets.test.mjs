import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const publisher = fileURLToPath(new URL('../scripts/publish-1password-secrets.ts', import.meta.url))
const title = 'dev:fixture'
const missing = {
  status: 1,
  stderr: `[ERROR] 2026/11/30 02:00:00 "${title}" isn't an item. Specify the item with its UUID, name, or domain.`,
}
const existing = {
  id: 'existing-item-id',
  title,
  category: 'SECURE_NOTE',
  fields: [
    { id: 'old-id', label: 'local.FIXTURE_TOKEN', type: 'STRING', value: 'old-value' },
    { label: 'notesPlain', type: 'STRING', value: 'keep-this-note' },
  ],
}

const fakeOp = `#!/usr/bin/env node
const fs = require('node:fs')
const [resource, command, ...args] = process.argv.slice(2)
const fixture = JSON.parse(process.env.PUBLISH_TEST_FIXTURE)
if (resource !== 'item') process.exit(2)
const call = { command, args }
if (command === 'create' || command === 'edit') {
  call.template = JSON.parse(fs.readFileSync(args[args.indexOf('--template') + 1], 'utf8'))
}
fs.appendFileSync(process.env.PUBLISH_TEST_LOG, JSON.stringify(call) + '\\n')
const reply = fixture[command]
if (!reply) process.exit(2)
process.stdout.write(reply.stdout ?? '')
process.stderr.write(reply.stderr ?? '')
process.exitCode = reply.status ?? 0
`

function publish(t, fixture, ...args) {
  const dir = mkdtempSync(join(tmpdir(), 'test-publish-1password-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const logPath = join(dir, 'commands.jsonl')
  writeFileSync(join(dir, 'op'), fakeOp, { mode: 0o700 })
  writeFileSync(join(dir, '.env.local'), 'FIXTURE_TOKEN=synthetic-value\n', { flag: 'wx' })
  writeFileSync(logPath, '')

  const result = spawnSync('tsx', [publisher, '--item', title, ...args], {
    cwd: dir,
    env: {
      PATH: dir + delimiter + process.env.PATH,
      PUBLISH_TEST_FIXTURE: JSON.stringify(fixture),
      PUBLISH_TEST_LOG: logPath,
    },
    encoding: 'utf8',
  })
  assert.ifError(result.error)
  const calls = readFileSync(logPath, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse)
  return { ...result, calls, commands: calls.map(({ command }) => command) }
}

for (const [name, get, diagnostic] of [
  ['ambiguous title', { status: 1, stderr: 'Multiple items match' }, /item get failed/],
  ['transient failure', { status: 1, stderr: '503 service unavailable' }, /item get failed/],
  ['expired session', { status: 1, stderr: 'You are not currently signed in' }, /item get failed/],
  ['denied access', { status: 1, stderr: 'Permission denied: private-error-detail' }, /item get failed/],
  ['mixed diagnostics', { ...missing, stderr: missing.stderr + '\nPermission denied' }, /item get failed/],
  ['malformed JSON', { stdout: '{"value":"private-error-detail"' }, /malformed JSON/],
  ['missing item identity', { stdout: '{"fields":[]}' }, /invalid item data/],
  ['invalid field container', { stdout: JSON.stringify({ ...existing, fields: {} }) }, /invalid item data/],
  ['invalid field entry', { stdout: JSON.stringify({ ...existing, fields: [null] }) }, /invalid item data/],
]) {
  test(`lookup aborts on ${name}`, (t) => {
    const result = publish(t, { get, list: { stdout: '[]' }, create: {}, edit: {} })
    assert.equal(result.status, 1)
    assert.deepEqual(result.commands, ['get'])
    assert.match(result.stderr, diagnostic)
    assert.doesNotMatch(result.stderr, /private-error-detail/)
  })
}

for (const [name, list, diagnostic] of [
  ['failed listing', { status: 1 }, /item list failed/],
  ['incomplete listing', { stdout: '[]', stderr: 'failed to list one vault' }, /reported a diagnostic/],
  ['malformed JSON', { stdout: '[{' }, /malformed JSON/],
  ['invalid list container', { stdout: '{}' }, /invalid item list/],
  ['invalid list entry', { stdout: '[{"id":"other-item"}]' }, /invalid item list/],
  ['matching title', { stdout: JSON.stringify([{ id: 'other-id', title: title.toUpperCase() }]) }, /found a matching item/],
  ['matching ID', { stdout: JSON.stringify([{ id: title, title: 'other title' }]) }, /found a matching item/],
]) {
  test(`absence check aborts on ${name}`, (t) => {
    const result = publish(t, { get: missing, list, create: {}, edit: {} })
    assert.equal(result.status, 1)
    assert.deepEqual(result.commands, ['get', 'list'])
    assert.match(result.stderr, diagnostic)
  })
}

test('creates once after both checks establish absence', (t) => {
  const list = { stdout: JSON.stringify([{ id: 'other-id', title: 'other title' }]) }
  const result = publish(t, { get: missing, list, create: {} })
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(result.commands, ['get', 'list', 'create'])
  assert.ok(result.calls[1].args.includes('--include-archive'))
  assert.deepEqual(result.calls[2].template, {
    title,
    category: 'SECURE_NOTE',
    fields: [{ label: 'local.FIXTURE_TOKEN', type: 'STRING', value: 'synthetic-value' }],
  })
})

test('updates the fetched item by ID and preserves unrelated fields', (t) => {
  const result = publish(t, { get: { stdout: JSON.stringify(existing) }, edit: {} })
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(result.commands, ['get', 'edit'])
  assert.equal(result.calls[1].args.at(-1), existing.id)
  assert.deepEqual(result.calls[1].template, {
    ...existing,
    fields: [{ ...existing.fields[0], value: 'synthetic-value' }, existing.fields[1]],
  })
})

test('dry run makes no 1Password calls', (t) => {
  const result = publish(t, {}, '--dry-run')
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(result.commands, [])
})
