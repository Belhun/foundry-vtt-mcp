/**
 * Symlink packages/foundry-module into Foundry User Data/modules/foundry-mcp-bridge.
 * Reads dataPath from foundryconfig.json (copy from foundryconfig.json.example).
 *
 * The module folder name must stay foundry-mcp-bridge — the MCP server expects it.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const clean = process.argv.includes('--clean');
const modulePackageDir = path.join(root, 'packages', 'foundry-module');
const manifestPath = path.join(modulePackageDir, 'module.json');

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function getDataPath() {
  const configPath = path.join(root, 'foundryconfig.json');
  if (!fs.existsSync(configPath)) {
    throw new Error(
      'foundryconfig.json not found. Copy foundryconfig.json.example and set dataPath to your Foundry User Data folder.'
    );
  }
  const config = readJson(configPath);
  if (!config.dataPath) {
    throw new Error('foundryconfig.json must define "dataPath"');
  }
  return path.resolve(config.dataPath.replace(/^~/, process.env.USERPROFILE || process.env.HOME || ''));
}

if (!fs.existsSync(manifestPath)) {
  throw new Error(`Missing manifest: ${manifestPath}`);
}

const manifest = readJson(manifestPath);
const moduleId = manifest.id;
if (!moduleId) {
  throw new Error('packages/foundry-module/module.json is missing "id"');
}

const builtMain = path.join(modulePackageDir, 'dist', 'main.js');
if (!fs.existsSync(builtMain)) {
  throw new Error('packages/foundry-module/dist/main.js not found. Run "npm run build:foundry" first.');
}

const dataPath = getDataPath();
const dataDir = path.join(dataPath, 'Data');
const modulesDir = path.join(dataDir, 'modules');
const linkPath = path.join(modulesDir, moduleId);

if (!fs.existsSync(dataDir)) {
  throw new Error(`Foundry Data folder not found at ${dataDir}`);
}

if (!fs.existsSync(modulesDir)) {
  fs.mkdirSync(modulesDir, { recursive: true });
}

if (clean) {
  if (fs.existsSync(linkPath)) {
    const stat = fs.lstatSync(linkPath);
    if (stat.isSymbolicLink() || stat.isJunction()) {
      fs.rmSync(linkPath, { recursive: true, force: true });
      console.log(`Removed link ${linkPath}`);
    } else {
      throw new Error(
        `${linkPath} exists and is not a symlink. Remove or rename it manually before linking.`
      );
    }
  } else {
    console.log(`Nothing to remove at ${linkPath}`);
  }
  process.exit(0);
}

if (fs.existsSync(linkPath)) {
  const stat = fs.lstatSync(linkPath);
  if (stat.isSymbolicLink() || stat.isJunction()) {
    console.log(`Already linked: ${linkPath}`);
    process.exit(0);
  }
  throw new Error(
    `${linkPath} already exists and is not a symlink. Remove the installed copy first, then run link again.`
  );
}

const linkType = process.platform === 'win32' ? 'junction' : 'dir';
fs.symlinkSync(modulePackageDir, linkPath, linkType);
console.log(`Linked ${modulePackageDir}`);
console.log(`   -> ${linkPath}`);
console.log(`Enable module "${moduleId}" in your world, then reload Foundry (F5).`);
