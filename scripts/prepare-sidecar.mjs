// Prepares everything the Tauri desktop app needs to run the Express API
// as a sidecar process:
//
//   src-tauri/binaries/editroom-node-<triple>[.exe]  the Node runtime (externalBin)
//   src-tauri/sidecar/server.mjs                   self-contained server bundle
//   src-tauri/sidecar/dist/                        built client served by it
//
// It copies the Node binary that runs this script, so build the desktop app
// with the Node version you want to ship (22.13+, needed for node:sqlite). Run `npm run build:client`
// first for a release build; tauri.conf.json does this in beforeBuildCommand.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 13)) {
  console.error(
    `[prepare-sidecar] Node ${process.version} is too old: the bundled server keeps user accounts in node:sqlite, which needs Node 22.13 or newer.`
  );
  process.exit(1);
}

const root = path.resolve(import.meta.dirname, '..');
const tauriDir = path.join(root, 'src-tauri');

// 1. Server bundle.
execFileSync(process.execPath, [path.join(root, 'scripts/build-server.mjs'), '--sidecar'], {
  cwd: root,
  stdio: 'inherit',
});

// 2. Client build next to it (server.ts serves `${__dirname}/dist`).
const distSrc = path.join(root, 'dist');
const distDst = path.join(tauriDir, 'sidecar', 'dist');
fs.rmSync(distDst, { recursive: true, force: true });
if (fs.existsSync(distSrc)) {
  fs.cpSync(distSrc, distDst, { recursive: true });
} else {
  // `tauri dev` loads the Vite dev server instead, but the bundler still
  // expects the resource folder to exist.
  fs.mkdirSync(distDst, { recursive: true });
  console.warn('[prepare-sidecar] dist/ not found; run `npm run build:client` for a release build.');
}

// 3. Node runtime as a Tauri externalBin.
const triple =
  process.env.TAURI_ENV_TARGET_TRIPLE ||
  execFileSync('rustc', ['--print', 'host-tuple'], { encoding: 'utf8' }).trim();
const ext = triple.includes('windows') ? '.exe' : '';
const binDir = path.join(tauriDir, 'binaries');
const nodeDst = path.join(binDir, `editroom-node-${triple}${ext}`);
fs.mkdirSync(binDir, { recursive: true });
fs.copyFileSync(process.execPath, nodeDst);
fs.chmodSync(nodeDst, 0o755);
console.log(`[prepare-sidecar] Node ${process.version} -> ${path.relative(root, nodeDst)}`);
