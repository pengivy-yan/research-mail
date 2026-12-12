import { build } from 'esbuild'
import { copyFile } from 'node:fs/promises'
await build({ entryPoints: ['src/desktop/main.ts'], outfile: 'desktop-build/main.cjs', bundle: true, platform: 'node', format: 'cjs', packages: 'external' })
await copyFile('src/desktop/preload.cjs', 'desktop-build/preload.cjs')