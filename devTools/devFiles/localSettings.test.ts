import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { readLocalSettings, updateLocalSettings } from './localSettings';
import { DevFilesError } from './http';

// p841 D1: the developer's aekasha.local.json, here in a temporary folder
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'aek-p841-settings-'));
const FILE = path.join(TMP, 'aekasha.local.json');

const writeRaw = (content: string) => fs.writeFileSync(FILE, content);
const readJson = () => JSON.parse(fs.readFileSync(FILE, 'utf-8')) as Record<string, unknown>;
const errorCode = async (promise: Promise<unknown>) => {
  try {
    await promise;
    return null;
  } catch (err) {
    return err instanceof DevFilesError ? err.code : String(err);
  }
};

beforeEach(() => fs.rmSync(FILE, { force: true }));
afterAll(() => fs.rmSync(TMP, { recursive: true, force: true }));

describe('readLocalSettings', () => {
  it('reads a missing file as the defaults', async () => {
    expect(await readLocalSettings(FILE)).toEqual({
      settings: { editor: { mode: 'AUTO' } },
      file: 'aekasha.local.json',
      exists: false,
      warning: null,
    });
  });

  it('puts the file’s values over the defaults', async () => {
    writeRaw(JSON.stringify({ editor: { preset: 'cursor', command: 'cursor --reuse-window' } }));
    const body = await readLocalSettings(FILE);
    expect(body.settings.editor).toEqual({
      mode: 'AUTO',
      preset: 'cursor',
      command: 'cursor --reuse-window',
    });
    expect(body.exists).toBe(true);
    expect(body.warning).toBeNull();
  });

  it('keeps a top-level key it doesn’t know (a later branch’s settings)', async () => {
    writeRaw(JSON.stringify({ editor: { mode: 'URL' }, later: { x: 1 } }));
    expect((await readLocalSettings(FILE)).warning).toBeNull();
  });

  it.each([
    ['not JSON', '{ "editor": ', /isn't JSON/],
    ['an unknown mode', '{ "editor": { "mode": "TELEPATHY" } }', /editor\.mode/],
    ['a typo in the editor section', '{ "editor": { "comand": "code" } }', /comand/],
    ['a javascript: template', '{ "editor": { "urlTemplate": "javascript:alert(1)" } }', /scheme/],
    ['a two-line command', '{ "editor": { "command": "code\\nrm -rf ~" } }', /one line/],
  ])('reads %s as the defaults with a warning', async (_name, content, warning) => {
    writeRaw(content);
    const body = await readLocalSettings(FILE);
    expect(body.settings.editor).toEqual({ mode: 'AUTO' });
    expect(body.exists).toBe(true);
    expect(body.warning).toMatch(/^aekasha\.local\.json: /);
    expect(body.warning).toMatch(warning);
  });
});

describe('updateLocalSettings', () => {
  it('creates the file with its $schema', async () => {
    const body = await updateLocalSettings({ editor: { mode: 'URL', preset: 'vscode-wsl' } }, FILE);
    expect(body.settings.editor).toEqual({ mode: 'URL', preset: 'vscode-wsl' });
    expect(readJson()).toEqual({
      $schema: './.schemas/localSettings.schema.json',
      editor: { mode: 'URL', preset: 'vscode-wsl' },
    });
    expect(fs.readFileSync(FILE, 'utf-8')).toMatch(/\n$/); // Prettier's
  });

  it('merges into the file, keeping its other keys, and null removes a key', async () => {
    writeRaw(
      JSON.stringify({
        later: { x: 1 },
        editor: { mode: 'SERVER', command: 'code', preset: 'zed' },
      })
    );
    await updateLocalSettings({ editor: { mode: 'URL', preset: null } }, FILE);
    expect(readJson()).toEqual({
      later: { x: 1 },
      editor: { mode: 'URL', command: 'code' },
      $schema: './.schemas/localSettings.schema.json',
    });
  });

  it('drops an emptied section', async () => {
    await updateLocalSettings({ editor: { mode: 'OFF' } }, FILE);
    const body = await updateLocalSettings({ editor: { mode: null } }, FILE);
    expect(body.settings.editor).toEqual({ mode: 'AUTO' });
    expect(readJson()).toEqual({ $schema: './.schemas/localSettings.schema.json' });
  });

  it('leaves an unchanged file alone', async () => {
    await updateLocalSettings({ editor: { mode: 'URL' } }, FILE);
    const time = new Date(2000, 0, 1);
    fs.utimesSync(FILE, time, time);
    await updateLocalSettings({ editor: { mode: 'URL' } }, FILE);
    expect(fs.statSync(FILE).mtime.getTime()).toBe(time.getTime());
  });

  it.each([
    ['an unknown section', { other: {} }],
    ['an unknown key', { editor: { comand: 'code' } }],
    ['an unknown preset', { editor: { preset: 'notepad' } }],
    ['a command (written by hand only)', { editor: { command: 'code' } }],
    ['a command’s removal', { editor: { command: null } }],
    ['an empty URL template', { editor: { urlTemplate: '' } }],
    ['a data: template', { editor: { urlTemplate: 'data:text/html,x' } }],
    ['not an object', 'URL'],
  ])('refuses %s (INVALID_SCHEMA), writing nothing', async (_name, update) => {
    expect(await errorCode(updateLocalSettings(update, FILE))).toBe('INVALID_SCHEMA');
    expect(fs.existsSync(FILE)).toBe(false);
  });

  it.each([
    ['isn’t JSON', '{ "editor": ', 'INVALID_JSON'],
    ['fails its schema', '{ "editor": { "mode": "TELEPATHY" } }', 'INVALID_SCHEMA'],
  ])('never writes over a file that %s', async (_name, content, code) => {
    writeRaw(content);
    expect(await errorCode(updateLocalSettings({ editor: { mode: 'URL' } }, FILE))).toBe(code);
    expect(fs.readFileSync(FILE, 'utf-8')).toBe(content);
  });

  it('runs overlapping updates one after the other', async () => {
    await Promise.all([
      updateLocalSettings({ editor: { mode: 'SERVER' } }, FILE),
      updateLocalSettings({ editor: { urlTemplate: 'x://{absPath}' } }, FILE),
      updateLocalSettings({ editor: { preset: 'vscode' } }, FILE),
    ]);
    expect(readJson().editor).toEqual({
      mode: 'SERVER',
      urlTemplate: 'x://{absPath}',
      preset: 'vscode',
    });
  });
});
