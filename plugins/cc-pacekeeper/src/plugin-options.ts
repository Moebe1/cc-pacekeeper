import * as fs from 'fs';
import * as path from 'path';

import { getClaudeConfigDir } from './vendor/claude-config-dir';

/**
 * The plugin option `keep_dropped_lines` (plugin.json `userConfig`). Claude
 * Code stores it in the USER settings file under
 * `pluginConfigs["cc-pacekeeper@<marketplace>"].options.keep_dropped_lines`
 * (project settings are not honoured) and passes it to hooks as an env var,
 * but not to the Bash tool where `save` runs, so the CLI reads the file.
 *
 * Only an explicit `false` (boolean or the string "false") turns it off;
 * anything missing, unreadable or odd leaves it on. When more than one
 * marketplace has a copy installed, the entry of the running copy decides
 * (its marketplace is the cache directory name above this file); when that
 * cannot be told (a checkout run directly), it is off only if every entry says so.
 */
export function keepDroppedLines(configDir: string = getClaudeConfigDir(), scriptDir: string = import.meta.dir): { on: boolean; source: string } {
    const isOff = (v: unknown): boolean => v === false || v === 'false';
    let entries: [string, unknown][] = [];
    try {
        const cfg = (JSON.parse(fs.readFileSync(path.join(configDir, 'settings.json'), 'utf8')) as { pluginConfigs?: Record<string, { options?: Record<string, unknown> }> }).pluginConfigs ?? {};
        entries = Object.entries(cfg).filter(([k]) => k.startsWith('cc-pacekeeper@')).map(([k, v]) => [k, v?.options?.keep_dropped_lines]);
    } catch { /* no settings file, or not JSON: the default */ }
    const mine = /[\\/]cache[\\/]([^\\/]+)[\\/]cc-pacekeeper[\\/]/.exec(scriptDir)?.[1];
    const own = mine === undefined ? undefined : entries.find(([k]) => k === `cc-pacekeeper@${mine}`);
    const decisive = own !== undefined ? [own] : entries;
    if (decisive.length > 0 && decisive.every(([, v]) => isOff(v))) return { on: false, source: `plugin option set to false in ${path.join(configDir, 'settings.json')} (${decisive.map(([k]) => k).join(', ')})` };
    return { on: true, source: entries.length > 0 && entries.some(([, v]) => isOff(v)) ? 'on: another marketplace\'s copy has it off, but this copy (or the majority) does not' : 'on (the default; not turned off in /config)' };
}
