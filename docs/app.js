// Fallout 2 browser launcher.
// Copies the user's own game files into the Origin Private File System once,
// loads them into the Emscripten file system on each launch, keeps saves in IndexedDB.

const $ = (id) => document.getElementById(id);

const ROOT_FILES = ['master.dat', 'critter.dat', 'patch000.dat', 'f2_res.dat'];
const REQUIRED = ['master.dat', 'critter.dat'];
const GAME_DIR = '/game';

const DEFAULT_CFG = `[debug]
mode=environment
output_map_data_info=0
show_load_info=0
show_script_messages=0
show_tile_num=0

[preferences]
brightness=1.000000
combat_difficulty=1
combat_looks=0
combat_messages=1
combat_speed=0
combat_taunts=1
game_difficulty=1
item_highlight=1
language_filter=0
mouse_sensitivity=1.000000
player_speedup=0
running=0
subtitles=0
target_highlight=2
text_base_delay=3.500000
text_line_delay=1.399994
violence_level=3

[sound]
cache_size=448
device=-1
dma=-1
initialize=1
irq=-1
master_volume=22281
music=1
music_path1=sound\\music\\
music_path2=sound\\music\\
music_volume=22281
port=-1
sndfx_volume=22281
sounds=1
speech=1
speech_volume=22281

[system]
art_cache_size=8
color_cycling=1
critter_dat=critter.dat
critter_patches=data
cycle_speed_factor=1
executable=game
free_space=20480
hashing=1
interrupt_walk=1
language=english
master_dat=master.dat
master_patches=data
scroll_lock=0
splash=2
`;

// ---------- UI helpers ----------

function showError(msg) {
  const el = $('error');
  el.textContent = msg;
  el.hidden = false;
}

function setProgress(fraction, text) {
  $('progress').hidden = false;
  $('fill').style.width = `${Math.round(fraction * 100)}%`;
  if (text !== undefined) $('status').textContent = text;
}

function fmtMB(bytes) {
  return `${(bytes / 1048576).toFixed(0)} MB`;
}

// ---------- OPFS storage ----------

async function gameRoot(create = false) {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle('game', { create });
}

async function dirFor(root, parts, create) {
  let dir = root;
  for (const p of parts) dir = await dir.getDirectoryHandle(p, { create });
  return dir;
}

async function readManifest() {
  try {
    const root = await gameRoot(false);
    const fh = await root.getFileHandle('manifest.json');
    const m = JSON.parse(await (await fh.getFile()).text());
    if (REQUIRED.every((n) => m.files.some((f) => f.path === n))) return m;
  } catch (_) {
    /* not stored yet */
  }
  return null;
}

async function clearStorage() {
  const root = await navigator.storage.getDirectory();
  try {
    await root.removeEntry('game', { recursive: true });
  } catch (_) {
    /* nothing to remove */
  }
}

// Decide which of the picked files the game needs and where they go.
function planFiles(fileList) {
  const files = Array.from(fileList);
  // Find the folder that holds master.dat; everything is relative to it.
  const rel = (f) => (f.webkitRelativePath || f.name).split('/');
  const masters = files.filter((f) => f.name.toLowerCase() === 'master.dat');
  if (masters.length === 0) return { error: 'master.dat not found in that folder.' };
  masters.sort((a, b) => rel(a).length - rel(b).length);
  const prefixLen = rel(masters[0]).length - 1;

  const plan = [];
  for (const f of files) {
    const parts = rel(f).slice(prefixLen);
    if (parts.length === 0) continue;
    const lower = parts.map((p) => p.toLowerCase());
    const top = lower[0];
    if (lower.length === 1 && ROOT_FILES.includes(top)) {
      plan.push({ file: f, parts: lower });
    } else if (lower.length > 1 && top === 'data') {
      plan.push({ file: f, parts: lower });
    }
  }
  const have = (n) => plan.some((p) => p.parts.length === 1 && p.parts[0] === n);
  for (const n of REQUIRED) {
    if (!have(n)) return { error: `${n} not found in that folder.` };
  }
  return { plan };
}

async function storeFiles(plan) {
  await clearStorage();
  const root = await gameRoot(true);
  const total = plan.reduce((s, p) => s + p.file.size, 0);
  let done = 0;
  const manifest = { files: [] };

  for (const { file, parts } of plan) {
    const dir = await dirFor(root, parts.slice(0, -1).map((p) => 'f_' + p), true);
    const fh = await dir.getFileHandle('f_' + parts[parts.length - 1], { create: true });
    const w = await fh.createWritable();
    const reader = file.stream().getReader();
    for (;;) {
      const { value, done: end } = await reader.read();
      if (end) break;
      await w.write(value);
      done += value.length;
      setProgress(done / total, `Copying game files to browser storage: ${fmtMB(done)} of ${fmtMB(total)}`);
    }
    await w.close();
    manifest.files.push({ path: parts.join('/'), size: file.size });
  }

  const mf = await root.getFileHandle('manifest.json', { create: true });
  const mw = await mf.createWritable();
  await mw.write(JSON.stringify(manifest));
  await mw.close();
  return manifest;
}

async function opfsFile(root, path) {
  const parts = path.split('/');
  const dir = await dirFor(root, parts.slice(0, -1).map((p) => 'f_' + p), false);
  const fh = await dir.getFileHandle('f_' + parts[parts.length - 1]);
  return fh.getFile();
}

// ---------- Emscripten FS ----------

async function loadGameFiles(FS, manifest) {
  const root = manifest.sessionOnly ? null : await gameRoot(false);
  const total = manifest.files.reduce((s, f) => s + f.size, 0);
  let done = 0;
  for (const entry of manifest.files) {
    const full = `${GAME_DIR}/${entry.path}`;
    const slash = full.lastIndexOf('/');
    FS.mkdirTree(full.slice(0, slash));
    FS.writeFile(full, new Uint8Array(0));
    FS.truncate(full, entry.size); // allocates the exact size once
    const file = entry.file || (await opfsFile(root, entry.path));
    const stream = FS.open(full, 'r+');
    const reader = file.stream().getReader();
    let pos = 0;
    for (;;) {
      const { value, done: end } = await reader.read();
      if (end) break;
      FS.write(stream, value, 0, value.length, pos);
      pos += value.length;
      done += value.length;
      if ((pos & 0xfffff) < value.length) {
        setProgress(done / total, `Loading game: ${fmtMB(done)} of ${fmtMB(total)}`);
        await new Promise((r) => setTimeout(r));
      }
    }
    FS.close(stream);
  }
}

function idbSync(FS, populate) {
  return new Promise((resolve, reject) => {
    FS.syncfs(populate, (err) => (err ? reject(err) : resolve()));
  });
}

// ---------- zip (stored) for save backups ----------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function makeZip(entries) {
  const enc = new TextEncoder();
  const chunks = [];
  const central = [];
  let offset = 0;
  const push = (u8) => {
    chunks.push(u8);
    offset += u8.length;
  };
  for (const { name, data } of entries) {
    const nameBytes = enc.encode(name);
    const crc = crc32(data);
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true);
    h.setUint16(4, 20, true);
    h.setUint16(6, 0x0800, true);
    h.setUint16(8, 0, true);
    h.setUint32(14, crc, true);
    h.setUint32(18, data.length, true);
    h.setUint32(22, data.length, true);
    h.setUint16(26, nameBytes.length, true);
    const localOffset = offset;
    push(new Uint8Array(h.buffer));
    push(nameBytes);
    push(data);
    central.push({ nameBytes, crc, size: data.length, localOffset });
  }
  const cdStart = offset;
  for (const c of central) {
    const h = new DataView(new ArrayBuffer(46));
    h.setUint32(0, 0x02014b50, true);
    h.setUint16(4, 20, true);
    h.setUint16(6, 20, true);
    h.setUint16(8, 0x0800, true);
    h.setUint32(16, c.crc, true);
    h.setUint32(20, c.size, true);
    h.setUint32(24, c.size, true);
    h.setUint16(28, c.nameBytes.length, true);
    h.setUint32(42, c.localOffset, true);
    push(new Uint8Array(h.buffer));
    push(c.nameBytes);
  }
  const cdSize = offset - cdStart;
  const e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true);
  e.setUint16(8, central.length, true);
  e.setUint16(10, central.length, true);
  e.setUint32(12, cdSize, true);
  e.setUint32(16, cdStart, true);
  push(new Uint8Array(e.buffer));
  return new Blob(chunks, { type: 'application/zip' });
}

async function readZip(buf) {
  const dv = new DataView(buf);
  const u8 = new Uint8Array(buf);
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 65557); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('Not a zip file.');
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const dec = new TextDecoder();
  const out = [];
  for (let i = 0; i < count; i++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('Bad zip directory.');
    const method = dv.getUint16(p + 10, true);
    const csize = dv.getUint32(p + 20, true);
    const nlen = dv.getUint16(p + 28, true);
    const xlen = dv.getUint16(p + 30, true);
    const clen = dv.getUint16(p + 32, true);
    const lho = dv.getUint32(p + 42, true);
    const name = dec.decode(u8.subarray(p + 46, p + 46 + nlen));
    p += 46 + nlen + xlen + clen;
    if (name.endsWith('/')) continue;
    const lnlen = dv.getUint16(lho + 26, true);
    const lxlen = dv.getUint16(lho + 28, true);
    const start = lho + 30 + lnlen + lxlen;
    let data = u8.slice(start, start + csize);
    if (method === 8) {
      const ds = new DecompressionStream('deflate-raw');
      const res = new Response(new Blob([data]).stream().pipeThrough(ds));
      data = new Uint8Array(await res.arrayBuffer());
    } else if (method !== 0) {
      throw new Error('Unsupported zip compression.');
    }
    out.push({ name, data });
  }
  return out;
}

// ---------- saves ----------

const SAVE_DIR = `${GAME_DIR}/data/SAVEGAME`;

function walk(FS, dir, base = '') {
  const found = [];
  for (const name of FS.readdir(dir)) {
    if (name === '.' || name === '..') continue;
    const full = `${dir}/${name}`;
    const rel = base ? `${base}/${name}` : name;
    if (FS.isDir(FS.stat(full).mode)) found.push(...walk(FS, full, rel));
    else found.push({ full, rel });
  }
  return found;
}

function exportSaves(FS) {
  const files = walk(FS, SAVE_DIR);
  if (files.length === 0) {
    $('savestate').textContent = 'No saves yet.';
    return;
  }
  const blob = makeZip(files.map((f) => ({ name: f.rel, data: FS.readFile(f.full) })));
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'fallout2-saves.zip';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

async function importSaves(FS, file, syncNow) {
  const entries = await readZip(await file.arrayBuffer());
  let n = 0;
  for (const { name, data } of entries) {
    let rel = name.replace(/\\/g, '/');
    rel = rel.replace(/^(data\/)?savegame\//i, '');
    if (!rel || rel.includes('..')) continue;
    const full = `${SAVE_DIR}/${rel}`;
    FS.mkdirTree(full.slice(0, full.lastIndexOf('/')));
    FS.writeFile(full, data);
    n++;
  }
  await syncNow();
  $('savestate').textContent = `Imported ${n} files.`;
}

// ---------- launch ----------

let launched = false;

async function launch(manifest) {
  if (launched) return;
  launched = true;
  $('setup').hidden = true;
  $('ready').hidden = true;
  const [w, h] = $('res').value.split('x').map(Number);

  setProgress(0, 'Starting engine...');
  const canvas = $('canvas');
  const Module = await window.createFalloutModule({
    canvas,
    noInitialRun: true,
    print: (t) => console.log(t),
    printErr: (t) => console.warn(t),
  });
  const FS = Module.FS;

  FS.mkdirTree(GAME_DIR);
  await loadGameFiles(FS, manifest);

  // Persistent saves and config.
  const IDBFS = FS.filesystems.IDBFS;
  FS.mkdirTree(SAVE_DIR);
  FS.mount(IDBFS, {}, SAVE_DIR);
  FS.mkdirTree(`${GAME_DIR}/cfg`);
  FS.mount(IDBFS, {}, `${GAME_DIR}/cfg`);
  await idbSync(FS, true);
  if (!FS.analyzePath(`${GAME_DIR}/cfg/fallout2.cfg`).exists) {
    FS.writeFile(`${GAME_DIR}/cfg/fallout2.cfg`, DEFAULT_CFG);
  }
  FS.symlink(`${GAME_DIR}/cfg/fallout2.cfg`, `${GAME_DIR}/fallout2.cfg`);

  FS.writeFile(
    `${GAME_DIR}/f2_res.ini`,
    `[MAIN]\nSCR_WIDTH=${w}\nSCR_HEIGHT=${h}\nWINDOWED=1\nSCALE_2X=0\nf2_res_dat=f2_res.dat\nf2_res_patches=data\\\n`
  );

  FS.chdir(GAME_DIR);

  let syncing = false;
  const syncNow = async () => {
    if (syncing) return;
    syncing = true;
    try {
      await idbSync(FS, false);
      $('savestate').textContent = `Saved ${new Date().toLocaleTimeString()}`;
    } catch (e) {
      console.warn('save sync failed', e);
      $('savestate').textContent = 'Save sync failed';
    } finally {
      syncing = false;
    }
  };
  setInterval(syncNow, 8000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') syncNow();
  });
  window.addEventListener('pagehide', syncNow);

  // Toolbar.
  const bar = $('toolbar');
  bar.style.display = 'none';
  let hideTimer = 0;
  document.addEventListener('mousemove', (e) => {
    if (e.clientY < 3) {
      bar.style.display = 'flex';
      bar.style.opacity = '1';
      clearTimeout(hideTimer);
      hideTimer = setTimeout(() => (bar.style.display = 'none'), 4000);
    }
  });
  $('fs').onclick = () => (document.fullscreenElement ? document.exitFullscreen() : $('stage').requestFullscreen());
  $('export').onclick = () => exportSaves(FS);
  $('import').onchange = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      await importSaves(FS, f, syncNow);
    } catch (err) {
      $('savestate').textContent = `Import failed: ${err.message}`;
    }
    e.target.value = '';
  };

  $('launcher').hidden = true;
  $('stage').hidden = false;
  canvas.focus();

  try {
    Module.callMain([]);
  } catch (e) {
    if (e !== 'unwind') console.error(e);
  }
}

async function showReady() {
  const manifest = await readManifest();
  $('setup').hidden = !!manifest;
  $('ready').hidden = !manifest;
  $('progress').hidden = true;
  return manifest;
}

async function main() {
  if (!navigator.storage || !navigator.storage.getDirectory) {
    showError('This browser lacks the storage API the game needs. Use a current Chrome, Edge, Firefox or Safari.');
    return;
  }
  try {
    await navigator.storage.persist();
  } catch (_) {
    /* optional */
  }

  let manifest = await showReady();

  $('folder').onchange = async (e) => {
    $('error').hidden = true;
    const { plan, error } = planFiles(e.target.files);
    if (error) {
      showError(`${error} Pick the folder that contains your installed Fallout 2 files.`);
      return;
    }
    $('setup').hidden = true;
    try {
      manifest = await storeFiles(plan);
      await showReady();
    } catch (err) {
      // Not enough browser storage (private window, small disk). Play from the
      // picked files for this visit only.
      await clearStorage().catch(() => {});
      manifest = {
        sessionOnly: true,
        files: plan.map((p) => ({ path: p.parts.join('/'), size: p.file.size, file: p.file })),
      };
      showError(`Browser storage is too small to keep the game files (${err.message}). The game runs from your folder for this visit only.`);
      $('progress').hidden = true;
      $('ready').hidden = false;
    }
  };

  $('play').onclick = async () => {
    try {
      await launch(manifest);
    } catch (err) {
      launched = false;
      showError(`Start failed: ${err.message || err}`);
      console.error(err);
    }
  };

  $('forget').onclick = async () => {
    await clearStorage();
    manifest = null;
    await showReady();
  };
}

// Load the engine script, then start.
const s = document.createElement('script');
s.src = 'fallout2-ce.js';
s.onload = main;
s.onerror = () => showError('Could not load the engine (fallout2-ce.js).');
document.head.appendChild(s);

window.addEventListener('error', (e) => console.error('page error', e.message));
