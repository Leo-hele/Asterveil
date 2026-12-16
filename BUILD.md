# Build instructions for reviewers

This source package contains the complete source of the submitted extension.
The uploaded extension ZIP is a minified production build produced from these
sources with the exact steps below.

## Requirements

| Component | Version | Notes |
| --- | --- | --- |
| Node.js | >= 22.13.0 | enforced by `engines` in `package.json` |
| npm | >= 10.9.0 | ships with Node.js 22.13+ |
| OS | Windows, macOS or Linux | no platform-specific build steps |
| Git | any recent version | only needed to clone; not needed for the build |

No other tools, API keys, secrets or private services are required. `npm
install` downloads all dependencies from the public npm registry and runs
`wxt prepare` automatically (declared as the `postinstall` script).

## Steps

1. Install dependencies:

   ```
   npm install
   ```

2. Build the unpacked extension for Firefox:

   - Asterveil (the free edition, submitted separately with the
     `-sources-light` package): `npm run build:light:firefox`
   - Asterveil Pro (submitted with the `-sources-full` package):
     `npm run build:full:firefox`

   The unpacked, buildable extension is written to `.output/Asterveil-firefox/`
   or `.output/Asterveil Pro-firefox/`, matching the contents of the submitted
   extension ZIP.

3. Optionally, to produce a ready-to-upload ZIP instead of an unpacked
   directory: `npm run zip:light:firefox` / `npm run zip:full:firefox`.

## Output mapping

| Command | Output directory | Edition |
| --- | --- | --- |
| `npm run build:light:firefox` | `.output/Asterveil-firefox/` | Asterveil |
| `npm run build:full:firefox` | `.output/Asterveil Pro-firefox/` | Asterveil Pro |

The build is deterministic for the same source revision and lockfile; a small
hash difference may appear from build-machine-dependent minification ordering
but the functional output is identical.

## Source layout

- `src/` — TypeScript source of all modules (entrypoints in `src/entrypoints/`)
- `build/` — build-time helper scripts (KaTeX asset copying, light-edition
  stripping, release publishing)
- `wxt.config.ts` — bundler configuration (WXT wraps Vite/Rolldown)
