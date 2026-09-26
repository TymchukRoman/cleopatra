#!/usr/bin/env node
/**
 * The runner's isolation config must sit next to the compiled gateway, because
 * gateway.ts resolves it relative to its own module rather than to process.cwd()
 * — a relative path there silently disables --settings and --strict-mcp-config
 * when the service starts from a different directory.
 */
import { copyFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const from = join(process.cwd(), 'packages', 'gateway');
const to = join(from, 'dist');
mkdirSync(to, { recursive: true });

for (const file of ['runner-settings.json', 'runner-mcp.json']) {
  copyFileSync(join(from, file), join(to, file));
}
// The overlay host (D-150) is a PowerShell script beside the module that starts it.
mkdirSync(join(to, 'overlays'), { recursive: true });
copyFileSync(join(from, 'src', 'overlays', 'overlay-host.ps1'), join(to, 'overlays', 'overlay-host.ps1'));
console.log('  runner config copied next to dist/');
