#!/usr/bin/env node
/**
 * Windows manual dev setup for ComfyUI + D&D Battlemaps models.
 * Mirrors installer/nsis/foundry-mcp-server.nsi paths so packages/mcp-server backend finds them.
 *
 * Default install: F:\FoundryMCPServer (C: often too small for ~15GB)
 * Junction: %LOCALAPPDATA%\FoundryMCPServer -> install dir (backend hardcodes AppData path)
 *
 * Usage:
 *   node scripts/setup-comfyui.mjs
 *   node scripts/setup-comfyui.mjs --gpu amd
 *   node scripts/setup-comfyui.mjs --install-dir "F:\FoundryMCPServer"
 *   node scripts/setup-comfyui.mjs --skip-models
 *   node scripts/setup-comfyui.mjs --skip-comfyui
 */
import { execSync, spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const sevenZip = path.join(repoRoot, 'installer', 'nsis', '7zr.exe');

const DEFAULT_INSTALL_DIR =
  process.env.FOUNDRY_MCP_INSTALL_DIR || 'F:\\FoundryMCPServer';

const COMFYUI_RELEASE_FALLBACK = {
  nvidia:
    'https://github.com/Comfy-Org/ComfyUI/releases/download/v0.11.1/ComfyUI_windows_portable_nvidia.7z',
  amd: 'https://github.com/Comfy-Org/ComfyUI/releases/download/v0.11.1/ComfyUI_windows_portable_amd.7z',
};

const MODELS = [
  {
    name: 'D&D Battlemaps YAML',
    url: 'https://huggingface.co/AdamDooley/dnd-battlemaps-sdxl-1.0-mirror/resolve/main/dDBattlemapsSDXL10_upscaleV10.yaml',
    dest: ['ComfyUI', 'ComfyUI', 'models', 'configs', 'dDBattlemapsSDXL10_upscaleV10.yaml'],
    minBytes: 100,
  },
  {
    name: 'SDXL Base (~6.5GB)',
    url: 'https://huggingface.co/stabilityai/stable-diffusion-xl-base-1.0/resolve/main/sd_xl_base_1.0.safetensors',
    dest: ['ComfyUI', 'ComfyUI', 'models', 'checkpoints', 'sd_xl_base_1.0.safetensors'],
    minBytes: 5_000_000_000,
  },
  {
    name: 'SDXL VAE (~335MB)',
    url: 'https://huggingface.co/stabilityai/sdxl-vae/resolve/main/sdxl_vae.safetensors',
    dest: ['ComfyUI', 'ComfyUI', 'models', 'vae', 'sdxl_vae.safetensors'],
    minBytes: 300_000_000,
  },
  {
    name: 'D&D Battlemaps checkpoint (~6.5GB)',
    url: 'https://huggingface.co/AdamDooley/dnd-battlemaps-sdxl-1.0-mirror/resolve/main/dDBattlemapsSDXL10_upscaleV10.safetensors',
    dest: [
      'ComfyUI',
      'ComfyUI',
      'models',
      'checkpoints',
      'dDBattlemapsSDXL10_upscaleV10.safetensors',
    ],
    minBytes: 5_000_000_000,
  },
  {
    name: 'D&D Battlemaps license',
    url: 'https://huggingface.co/AdamDooley/dnd-battlemaps-sdxl-1.0-mirror/raw/main/license.txt',
    dest: ['ComfyUI', 'ComfyUI', 'models', 'checkpoints', 'dDBattlemapsSDXL10_LICENSE.txt'],
    minBytes: 10,
    optional: true,
  },
];

function log(msg) {
  console.log(`[setup-comfyui] ${msg}`);
}

function detectGpuFlavor() {
  const nvidiaSmiPaths = [
    'C:\\Program Files\\NVIDIA Corporation\\NVSMI\\nvidia-smi.exe',
    'C:\\Windows\\System32\\nvidia-smi.exe',
  ];
  for (const smi of nvidiaSmiPaths) {
    if (!fs.existsSync(smi)) continue;
    try {
      execSync(`"${smi}" --query-gpu=name --format=csv,noheader`, { stdio: 'pipe' });
      return 'nvidia';
    } catch {
      // try next
    }
  }
  try {
    const out = execSync(
      'powershell -NoProfile -Command "(Get-CimInstance Win32_VideoController).Name -join \'|\'"',
      { encoding: 'utf8' }
    ).toLowerCase();
    if (out.includes('radeon') || out.includes('amd')) return 'amd';
    if (out.includes('nvidia') || out.includes('geforce') || out.includes('rtx')) return 'nvidia';
  } catch {
    // ignore
  }
  return 'nvidia';
}

function parseArgs(argv) {
  const args = {
    installDir: DEFAULT_INSTALL_DIR,
    gpu: detectGpuFlavor(),
    skipModels: false,
    skipComfyui: false,
    testStart: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--install-dir' && argv[i + 1]) args.installDir = argv[++i];
    else if (a === '--gpu' && argv[i + 1]) args.gpu = argv[++i].toLowerCase();
    else if (a === '--skip-models') args.skipModels = true;
    else if (a === '--skip-comfyui') args.skipComfyui = true;
    else if (a === '--test-start') args.testStart = true;
    else if (a === '--help' || a === '-h') {
      console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(0, 15).join('\n'));
      process.exit(0);
    }
  }
  if (!['nvidia', 'amd'].includes(args.gpu)) {
    throw new Error('--gpu must be nvidia or amd');
  }
  return args;
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function fileSize(filePath) {
  try {
    return fs.statSync(filePath).size;
  } catch {
    return 0;
  }
}

function download(url, dest, label) {
  ensureDir(path.dirname(dest));
  if (fs.existsSync(dest)) {
    log(`Already exists, skipping: ${path.basename(dest)}`);
    return;
  }
  log(`Downloading ${label}...`);
  log(`  -> ${dest}`);
  execSync(`curl.exe -L --fail --retry 3 --retry-delay 5 -o "${dest}" "${url}"`, {
    stdio: 'inherit',
  });
  const size = fileSize(dest);
  if (size === 0) throw new Error(`Download failed (empty file): ${dest}`);
  log(`Downloaded ${(size / 1024 / 1024).toFixed(1)} MB`);
}

function resolveComfyUIUrl(gpu) {
  try {
    const ps = `
      $release = Invoke-RestMethod -Uri 'https://api.github.com/repos/Comfy-Org/ComfyUI/releases/latest' -Headers @{ 'User-Agent' = 'foundry-vtt-mcp-setup' }
      $pattern = 'ComfyUI_windows_portable_${gpu}*.7z'
      $asset = $release.assets | Where-Object { $_.name -like $pattern } | Sort-Object name | Select-Object -First 1
      if ($asset) { Write-Output $asset.browser_download_url }
    `;
    const url = execSync(`powershell -NoProfile -Command "${ps.replace(/"/g, '\\"')}"`, {
      encoding: 'utf8',
    }).trim();
    if (url.startsWith('http')) return url;
  } catch {
    // fall through
  }
  log(`Using fallback ComfyUI URL for ${gpu}`);
  return COMFYUI_RELEASE_FALLBACK[gpu];
}

function ensureJunction(installDir) {
  const localAppData = process.env.LOCALAPPDATA;
  if (!localAppData) throw new Error('LOCALAPPDATA is not set');
  const junctionPath = path.join(localAppData, 'FoundryMCPServer');

  if (fs.existsSync(junctionPath)) {
    const stat = fs.lstatSync(junctionPath);
    if (stat.isSymbolicLink() || stat.isJunction()) {
      log(`Junction already exists: ${junctionPath}`);
      return;
    }
    if (path.resolve(junctionPath) === path.resolve(installDir)) {
      log(`Install dir is already the expected AppData path`);
      return;
    }
    throw new Error(
      `${junctionPath} exists and is not a junction. Move/remove it manually, then re-run.`
    );
  }

  ensureDir(installDir);
  log(`Creating junction:\n  ${junctionPath}\n  -> ${installDir}`);
  execSync(`cmd /c mklink /J "${junctionPath}" "${installDir}"`, { stdio: 'inherit' });
}

function installComfyUIPortable(installDir, gpu) {
  const comfyRoot = path.join(installDir, 'ComfyUI');
  const mainPyNested = path.join(comfyRoot, 'ComfyUI', 'main.py');
  const mainPyFlat = path.join(comfyRoot, 'main.py');

  if (fs.existsSync(mainPyNested) || fs.existsSync(mainPyFlat)) {
    log(`ComfyUI already present at ${comfyRoot}`);
    return;
  }

  if (!fs.existsSync(sevenZip)) {
    throw new Error(`7zr.exe not found at ${sevenZip}`);
  }

  const url = resolveComfyUIUrl(gpu);
  const tempDir = path.join(installDir, 'temp');
  const archivePath = path.join(tempDir, 'ComfyUI_windows_portable.7z');
  ensureDir(tempDir);

  download(url, archivePath, `ComfyUI portable (${gpu})`);

  log('Extracting ComfyUI (several minutes)...');
  if (fs.existsSync(comfyRoot)) fs.rmSync(comfyRoot, { recursive: true, force: true });
  execSync(`"${sevenZip}" x -y -bsp1 -o"${installDir}" "${archivePath}"`, { stdio: 'inherit' });

  const extractedPortable = path.join(installDir, 'ComfyUI_windows_portable');
  const extractedGpu = path.join(installDir, `ComfyUI_windows_portable_${gpu}`);
  if (fs.existsSync(extractedPortable)) {
    fs.renameSync(extractedPortable, comfyRoot);
  } else if (fs.existsSync(extractedGpu)) {
    fs.renameSync(extractedGpu, comfyRoot);
  } else {
    throw new Error('Could not find extracted ComfyUI folder after 7z extract');
  }

  fs.unlinkSync(archivePath);
  fs.rmdirSync(tempDir, { recursive: true });

  const modelsDir = path.join(comfyRoot, 'ComfyUI', 'models');
  ensureDir(path.join(modelsDir, 'checkpoints'));
  ensureDir(path.join(modelsDir, 'vae'));
  ensureDir(path.join(modelsDir, 'configs'));
  ensureDir(path.join(modelsDir, 'loras'));
  ensureDir(path.join(comfyRoot, 'ComfyUI', 'output'));

  log(`ComfyUI installed at ${comfyRoot}`);
}

function installModels(installDir) {
  for (const model of MODELS) {
    const dest = path.join(installDir, ...model.dest);
    const existing = fileSize(dest);
    if (existing >= (model.minBytes || 1)) {
      log(`Model OK (${(existing / 1024 / 1024).toFixed(1)} MB): ${path.basename(dest)}`);
      continue;
    }
    try {
      download(model.url, dest, model.name);
    } catch (err) {
      if (model.optional) {
        log(`Optional model skipped: ${model.name} (${err.message})`);
      } else {
        throw err;
      }
    }
  }
}

function writeDevScripts(installDir) {
  const comfyPortableRoot = path.join(installDir, 'ComfyUI');
  const rocmLlvmBin = path.join(
    comfyPortableRoot,
    'python_embeded',
    'Lib',
    'site-packages',
    '_rocm_sdk_core',
    'lib',
    'llvm',
    'bin'
  );
  const bat = `@echo off
REM Match ComfyUI portable AMD launch (run_amd_gpu.bat) + MCP port for Foundry bridge
set COMFYUI_HOST=127.0.0.1
set COMFYUI_PORT=31411
set ROCM_SDK_TARGET_FAMILY=custom
set "PATH=${rocmLlvmBin};%PATH%"
cd /d "${comfyPortableRoot}"
if not exist "python_embeded\\python.exe" (
  echo Embedded Python not found
  exit /b 1
)
python_embeded\\python.exe -s ComfyUI\\main.py --windows-standalone-build --port %COMFYUI_PORT% --listen %COMFYUI_HOST% --disable-auto-launch --dont-print-server
`;
  const batPath = path.join(installDir, 'start-comfyui-dev.bat');
  fs.writeFileSync(batPath, bat, 'utf8');
  log(`Wrote ${batPath}`);
}

function verifyLayout(installDir) {
  const candidates = [
    path.join(installDir, 'ComfyUI', 'ComfyUI', 'main.py'),
    path.join(installDir, 'ComfyUI', 'main.py'),
  ];
  const pythonCandidates = [
    path.join(installDir, 'ComfyUI', 'python_embeded', 'python.exe'),
    path.join(installDir, 'ComfyUI', 'ComfyUI', 'python_embeded', 'python.exe'),
  ];
  const mainPy = candidates.find(p => fs.existsSync(p));
  const pythonExe = pythonCandidates.find(p => fs.existsSync(p));
  if (!mainPy) throw new Error('main.py not found after install');
  if (!pythonExe) throw new Error('python_embeded\\python.exe not found after install');
  log(`main.py: ${mainPy}`);
  log(`python: ${pythonExe}`);
  const checkpoint = path.join(
    installDir,
    'ComfyUI',
    'ComfyUI',
    'models',
    'checkpoints',
    'dDBattlemapsSDXL10_upscaleV10.safetensors'
  );
  if (!fs.existsSync(checkpoint)) {
    log('WARNING: D&D Battlemaps checkpoint not present yet — map generation will fail until models finish downloading');
  } else {
    log(`checkpoint: ${(fileSize(checkpoint) / 1024 / 1024 / 1024).toFixed(2)} GB`);
  }
}

async function testComfyUI(installDir) {
  const comfyApp = path.join(installDir, 'ComfyUI', 'ComfyUI');
  const pythonExe = fs.existsSync(path.join(installDir, 'ComfyUI', 'python_embeded', 'python.exe'))
    ? path.join(installDir, 'ComfyUI', 'python_embeded', 'python.exe')
    : path.join(installDir, 'ComfyUI', 'ComfyUI', 'python_embeded', 'python.exe');

  log('Starting ComfyUI smoke test on port 31411 (60s timeout)...');
  const child = spawn(
    pythonExe,
    ['main.py', '--port', '31411', '--listen', '127.0.0.1', '--disable-auto-launch', '--dont-print-server'],
    { cwd: comfyApp, stdio: 'ignore', windowsHide: true }
  );

  const deadline = Date.now() + 120_000;
  let ok = false;
  while (Date.now() < deadline) {
    try {
      const res = await fetch('http://127.0.0.1:31411/system_stats', { signal: AbortSignal.timeout(5000) });
      if (res.ok) {
        ok = true;
        break;
      }
    } catch {
      // still starting
    }
    await new Promise(r => setTimeout(r, 3000));
  }

  child.kill();
  if (!ok) throw new Error('ComfyUI did not respond on http://127.0.0.1:31411/system_stats');
  log('ComfyUI smoke test passed');
}

async function main() {
  if (process.platform !== 'win32') {
    console.error('This script is for Windows manual dev setup. On Mac use installer/mac/setup-comfyui-headless.js');
    process.exit(1);
  }

  const args = parseArgs(process.argv.slice(2));
  const installDir = path.resolve(args.installDir);
  log(`Install directory: ${installDir}`);
  log(`GPU flavor: ${args.gpu}`);

  const freeGb = (() => {
    try {
      const drive = installDir.slice(0, 2);
      const out = execSync(
        `powershell -NoProfile -Command "(Get-PSDrive -Name '${drive[0]}').Free / 1GB"`,
        { encoding: 'utf8' }
      ).trim();
      return Number(out);
    } catch {
      return null;
    }
  })();
  if (freeGb !== null && freeGb < 20) {
    log(`WARNING: only ${freeGb.toFixed(1)} GB free on target drive — need ~15–20 GB for ComfyUI + models`);
  }

  ensureDir(installDir);
  ensureJunction(installDir);

  if (!args.skipComfyui) {
    installComfyUIPortable(installDir, args.gpu);
  }
  if (!args.skipModels) {
    installModels(installDir);
  }

  writeDevScripts(installDir);
  verifyLayout(installDir);

  log('');
  log('Done. Next steps:');
  log('  1. Restart Cursor (MCP server spawns ComfyUI when you generate a map)');
  log('  2. In Foundry: Enable MCP Bridge + Map Generation auto-start (or use Configure Map Generation)');
  log('  3. Test in Cursor: generate-map with a small prompt');
  log(`  4. Manual start (debug): ${path.join(installDir, 'start-comfyui-dev.bat')}`);
  log(`  5. Junction: %LOCALAPPDATA%\\FoundryMCPServer -> ${installDir}`);

  if (args.testStart) {
    await testComfyUI(installDir);
  }
}

main().catch(err => {
  console.error(`[setup-comfyui] ERROR: ${err.message}`);
  process.exit(1);
});
