import { realpathSync, existsSync } from 'node:fs';
import { resolve, relative, isAbsolute, join, dirname } from 'node:path';

/**
 * Keeping a path inside a directory, for real rather than lexically.
 *
 * Found by a security review of the project tools, and it applied to the
 * workspace tools too: `path.resolve` and `path.relative` never touch the
 * filesystem. So a check built from them is purely textual, and a symlink is
 * textually innocent — a junction at `<project>/esc` pointing at the owner's
 * home directory resolves to a path that is *inside* the project by every
 * lexical measure, passes, and is then read straight through.
 *
 * It was reachable rather than theoretical: `mklink` and `ln -s` are not
 * destructive, not installers and not system mutation, so the danger classifier
 * has no reason to stop an agent creating one first.
 *
 * The fix is to resolve the **real** path before comparing. A path that does not
 * exist yet — the common case for a write — has no realpath, so the walk goes up
 * to the deepest ancestor that does exist and resolves that. Anything a symlink
 * could redirect has by definition already been created.
 *
 * Symlinks that stay inside are still allowed. Repositories legitimately contain
 * them, and a rule that refuses all of them is one people work around.
 */

export class PathEscapes extends Error {
  constructor(path: string, boundary: string) {
    super(`"${path}" resolves outside ${boundary}.`);
    this.name = 'PathEscapes';
  }
}

/**
 * The real path of the deepest existing ancestor, with the missing tail appended.
 *
 * Never throws for a path that is merely absent — only the parts that exist can
 * be redirected, so only those need resolving.
 */
export function realpathDeepest(target: string): string {
  const missing: string[] = [];
  let current = resolve(target);

  // Bounded by the filesystem root: `dirname` of a root returns itself, which is
  // the loop's terminating condition rather than an assumption about depth.
  for (;;) {
    if (existsSync(current)) {
      try {
        return join(realpathSync(current), ...missing.reverse());
      } catch {
        // Raced, or a permission problem. Treat it as absent and keep walking.
      }
    }
    const parent = dirname(current);
    if (parent === current) return resolve(target);   // nothing on this path exists
    missing.push(current.slice(parent.length + 1));
    current = parent;
  }
}

/**
 * Resolves `path` inside `root`, or throws.
 *
 * Validates rather than clamps: silently rewriting `../../../Windows` into
 * something harmless hides that it was attempted, and the attempt is the
 * interesting part.
 */
export function confineToRoot(root: string, path: string, boundaryName: string): string {
  // The root itself is resolved too — a project registered through a symlinked
  // path would otherwise fail to match everything inside it.
  const realRoot = realpathDeepest(root);
  const target = realpathDeepest(resolve(isAbsolute(path) ? path : join(root, path)));

  const rel = relative(realRoot, target);
  if (rel.startsWith('..') || isAbsolute(rel)) throw new PathEscapes(path, boundaryName);

  return target;
}
