import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { keepDroppedLines } from '../plugin-options';
import { runDoctor } from '../doctor';

let DIR = '';
beforeEach(() => { DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'pace-opts-')); });
afterEach(() => { fs.rmSync(DIR, { recursive: true, force: true }); });

const write = (cfg: unknown): void => fs.writeFileSync(path.join(DIR, 'settings.json'), typeof cfg === 'string' ? cfg : JSON.stringify(cfg));
const entry = (v: unknown) => ({ options: { keep_dropped_lines: v } });
const CHECKOUT = '/somewhere/else/src'; // not a plugin cache path: the running marketplace cannot be told

describe('keepDroppedLines (the plugin option in the user settings file)', () => {
    test('on by default: no settings file, no pluginConfigs, no entry for this plugin', () => {
        expect(keepDroppedLines(DIR, CHECKOUT).on).toBe(true);
        write({ pluginConfigs: {} });
        expect(keepDroppedLines(DIR, CHECKOUT).on).toBe(true);
        write({ pluginConfigs: { 'other-plugin@m': entry(false) } });
        expect(keepDroppedLines(DIR, CHECKOUT).on).toBe(true);
    });

    test('an explicit false, as a boolean or the string "false", turns it off, under any marketplace name', () => {
        write({ pluginConfigs: { 'cc-pacekeeper@cc-pacekeeper': entry(false) } });
        expect(keepDroppedLines(DIR, CHECKOUT).on).toBe(false);
        write({ pluginConfigs: { 'cc-pacekeeper@my-fork': entry('false') } });
        const r = keepDroppedLines(DIR, CHECKOUT);
        expect(r.on).toBe(false);
        expect(r.source).toContain('cc-pacekeeper@my-fork');
    });

    test('anything else leaves it on: true, missing, odd values, unreadable or odd files', () => {
        for (const v of [true, 'true', undefined, null, 0, 'no', 'off', [], {}]) {
            write({ pluginConfigs: { 'cc-pacekeeper@m': entry(v) } });
            expect(keepDroppedLines(DIR, CHECKOUT).on).toBe(true);
        }
        for (const raw of ['{not json', '[]', 'null', '{"pluginConfigs": 5}', '{"pluginConfigs": {"cc-pacekeeper@m": 7}}']) {
            write(raw);
            expect(keepDroppedLines(DIR, CHECKOUT).on).toBe(true);
        }
    });

    test('with several marketplaces, the running copy\'s entry decides', () => {
        write({ pluginConfigs: { 'cc-pacekeeper@a': entry(false), 'cc-pacekeeper@b': entry(true) } });
        expect(keepDroppedLines(DIR, '/x/plugins/cache/a/cc-pacekeeper/0.12.0/src').on).toBe(false);
        expect(keepDroppedLines(DIR, '/x/plugins/cache/b/cc-pacekeeper/0.12.0/src').on).toBe(true);
    });

    test('when the running copy cannot be told, off needs every entry to say so', () => {
        write({ pluginConfigs: { 'cc-pacekeeper@a': entry(false), 'cc-pacekeeper@b': entry(true) } });
        expect(keepDroppedLines(DIR, CHECKOUT).on).toBe(true);
        write({ pluginConfigs: { 'cc-pacekeeper@a': entry(false), 'cc-pacekeeper@b': entry('false') } });
        expect(keepDroppedLines(DIR, CHECKOUT).on).toBe(false);
        // a copy from a marketplace with no entry falls back to the same rule
        write({ pluginConfigs: { 'cc-pacekeeper@a': entry(false) } });
        expect(keepDroppedLines(DIR, '/x/plugins/cache/zzz/cc-pacekeeper/0.12.0/src').on).toBe(false);
    });
});

describe('plugin.json userConfig', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(import.meta.dir, '..', '..', '.claude-plugin', 'plugin.json'), 'utf8')) as { userConfig?: Record<string, Record<string, unknown>> };

    test('declares keep_dropped_lines as a boolean that defaults to true, with only fields Claude Code accepts', () => {
        const opt = manifest.userConfig!.keep_dropped_lines!;
        expect(opt.type).toBe('boolean');
        expect(opt.default).toBe(true);
        expect(typeof opt.title).toBe('string');
        expect(typeof opt.description).toBe('string');
        // strict object: an unknown key stops the plugin loading; `options` also breaks Claude Code before 2.1.271
        expect(Object.keys(opt).sort()).toEqual(['default', 'description', 'title', 'type']);
        expect(Object.keys(manifest.userConfig!)).toEqual(['keep_dropped_lines']);
    });
});

describe('doctor', () => {
    test('says whether the check is on or off and where that comes from', async () => {
        const prev = process.env.CLAUDE_CONFIG_DIR;
        try {
            process.env.CLAUDE_CONFIG_DIR = DIR;
            const on = (await runDoctor({ network: false })).find(c => c.name === 'keep rules and decisions')!;
            expect(on.detail).toContain('on');
            write({ pluginConfigs: { 'cc-pacekeeper@m': entry(false) } });
            const off = (await runDoctor({ network: false })).find(c => c.name === 'keep rules and decisions')!;
            expect(off.detail).toContain('off');
            expect(off.detail).toContain('settings.json');
        } finally {
            if (prev === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = prev;
        }
    });
});
