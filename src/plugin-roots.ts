/**
 * Where a marketplace repo's plugins live. Read from `marketplace.json` sources, so a repo
 * isn't tied to a `plugins/` directory.
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

function readMarketplace(rootDir: string): { plugins?: unknown; metadata?: { pluginRoot?: unknown } } | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(join(rootDir, '.claude-plugin', 'marketplace.json'), 'utf-8'));
    return typeof parsed === 'object' && parsed !== null ? parsed : null;
  } catch {
    return null;
  }
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Resolve a relative marketplace `source` to a directory, honoring `metadata.pluginRoot`.
 * Returns the path that would be used even when it doesn't exist, so the caller can report it.
 */
export function resolvePluginSource(rootDir: string, source: string): string {
  const pluginRoot = readMarketplace(rootDir)?.metadata?.pluginRoot;
  // Only a bare name is relative to pluginRoot; `./x` and `.` are relative to the repo.
  if (typeof pluginRoot === 'string' && !source.startsWith('.')) {
    const prefixed = join(rootDir, pluginRoot, source);
    if (isDirectory(prefixed)) return prefixed;
  }
  return join(rootDir, source);
}

/**
 * Directories of the plugins `marketplace.json` lists by relative path, relative to `rootDir`
 * (`.` for the root itself). Object sources (github, npm, …) are remote and skipped.
 */
export function listedPluginRoots(rootDir: string): string[] {
  const plugins = readMarketplace(rootDir)?.plugins;
  if (!Array.isArray(plugins)) return [];
  const roots: string[] = [];
  for (const entry of plugins) {
    const source = (entry as { source?: unknown } | null)?.source;
    if (typeof source !== 'string' || isAbsolute(source) || source.startsWith('~/')) continue;
    const rel = relative(resolve(rootDir), resolve(resolvePluginSource(rootDir, source)));
    // A source that escapes the repo isn't ours to scan.
    if (rel === '..' || rel.startsWith(`..${sep}`)) continue;
    roots.push(rel === '' ? '.' : rel.split(sep).join('/'));
  }
  return [...new Set(roots)];
}

const hasPluginJson = (rootDir: string, plugin: string): boolean =>
  existsSync(join(rootDir, plugin, '.claude-plugin', 'plugin.json'));

/**
 * Directories with a `plugin.json` that sit where plugins are kept: `plugins/`, and any
 * directory that already holds a listed plugin. Includes the listed ones.
 */
export function pluginDirsOnDisk(rootDir: string): string[] {
  const parents = new Set(['plugins']);
  for (const root of listedPluginRoots(rootDir)) {
    const parent = dirname(root);
    if (parent !== '.') parents.add(parent);
  }

  const found: string[] = [];
  for (const parent of parents) {
    let entries;
    try {
      entries = readdirSync(join(rootDir, parent), { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      const plugin = `${parent}/${e.name}`;
      if (e.isDirectory() && hasPluginJson(rootDir, plugin)) found.push(plugin);
    }
  }
  return found;
}

/** Every plugin directory to scan: the listed ones that exist, plus unlisted ones on disk. */
export function pluginRoots(rootDir: string): string[] {
  const listed = listedPluginRoots(rootDir).filter((r) => isDirectory(join(rootDir, r)));
  return [...new Set([...listed, ...pluginDirsOnDisk(rootDir)])].sort();
}

/** True when the repo holds plugins below its root. */
export function hasSubPlugins(rootDir: string): boolean {
  return pluginRoots(rootDir).some((r) => r !== '.' && hasPluginJson(rootDir, r));
}
