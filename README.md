# Fallout 2 in the browser

Plays Fallout 2 in a desktop browser. It runs the [Fallout 2 Community Edition](https://github.com/alexbatalov/fallout2-ce) engine compiled to WebAssembly. You supply your own copy of the game (GOG or Steam). No game data is in this repo.

## Play

1. Open the page (GitHub Pages link or local server, see below).
2. Click **Choose game folder** and pick your installed Fallout 2 folder. It needs `master.dat`, `critter.dat` and `patch000.dat`.
3. The page copies the files into the browser's private storage once (about 480 MB). Later visits skip this step.
4. Pick a resolution and click **Play**.

Loading takes 10 to 30 seconds each visit, because the game files move from browser storage into memory.

## Saves

* The game saves into the browser (IndexedDB) and syncs about every 8 seconds and when you leave the tab.
* Move the mouse to the very top edge of the window to show the toolbar: **Fullscreen**, **Export saves** (downloads a `.zip`), **Import saves** (loads that `.zip` again).
* Export saves from time to time. Browsers can clear site data, Safari more than others.
* Saves from the Windows version live in `data/SAVEGAME`. Zip the `SLOT01`, `SLOT02`... folders and use **Import saves** to bring them over.

## Controls

Same as the original game. Mouse and keyboard. F4 saves, F5 loads, Esc opens the game menu.

## Publish on GitHub Pages

Option A, no build needed (the compiled engine is already in `docs/`):

1. Create a GitHub repo and push this folder to `main`.
2. Settings, Pages, Source: **Deploy from a branch**, branch `main`, folder `/docs`.

Option B, build in GitHub Actions:

1. Push to `main`.
2. Settings, Pages, Source: **GitHub Actions**. The workflow in `.github/workflows/pages.yml` builds the engine and deploys.

## Run locally

```
python -m http.server 8000 -d docs
```

Open http://localhost:8000. Plain `file://` does not work, the browser blocks storage there.

## Rebuild the engine

Install the Emscripten SDK 4.0.x, cmake and ninja. Activate emsdk, then:

```
./scripts/build.sh
```

The script clones fallout2-ce at a pinned commit, applies `patches/browser.patch` and writes `docs/fallout2-ce.js` and `docs/fallout2-ce.wasm`.

What the patch changes:

* CMake: Emscripten build with SDL2, zlib, Asyncify and IDBFS.
* Yields to the browser during the engine's blocking loops.
* Mouse: uses absolute canvas position instead of pointer lock.
* Larger audio buffer.

## Limits

* Desktop Chrome, Edge and Firefox work best. Touch input is not set up.
* English game files only.
* Memory use is high (around 1 GB) because the game files sit in RAM while you play.
* Sound starts after your first click on the page.

## Licenses

The engine is fallout2-ce under the Sustainable Use License (`LICENSE-fallout2-ce.md`). It allows personal and non-commercial use and free, non-commercial distribution. This repo contains a modified copy (see `patches/browser.patch`). Fallout and Fallout 2 belong to their owners. This project is not affiliated with them.
