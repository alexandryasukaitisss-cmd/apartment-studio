# Apartment Studio

[![ci](https://github.com/alexandryasukaitisss-cmd/apartment-studio/actions/workflows/ci.yml/badge.svg)](https://github.com/alexandryasukaitisss-cmd/apartment-studio/actions/workflows/ci.yml)

**Live demo:** <https://alexandryasukaitisss-cmd.github.io/apartment-studio/>

![Apartment Studio 2D plan, 3D volume, walkthrough, and cost estimate tour](docs/demo-tour.gif)

Apartment Studio helps you plan a renovation in the browser. Start with a demo apartment or import your own JSON project, then walk through a 2D plan and a 3D view, try wall and floor finishes, place furniture, mark doors, windows, sockets, and get a material and work estimate.

The planner saves your project in your browser. No account, cloud sync or telemetry is required.

The demo runs entirely in the browser. Product URL import needs the local server; offline HTML/text import and project JSON import work without it.

Version 0.3.0. Free for personal and non-commercial use ([PolyForm Noncommercial 1.0.0](LICENSE)).

Русская версия: [README.ru.md](README.ru.md).

## Demo and your own project

The first screen offers two paths:

- **Открыть демо** loads a demonstration apartment with a complete room layout, furniture, finishes, and estimate data.
- **Импортировать свой проект** loads a JSON export from this app or another compatible project.

The demo is a sample, not a measurement. Replace its geometry in **Размеры** or import your own project before buying materials.

## Run

Requirements: Node.js 20 or newer.

```sh
npm ci
npm run build
npm start
```

Open <http://127.0.0.1:4317>. The local server binds only to loopback.

For development, run the API and Vite in two terminals:

```sh
npm run server
npm run dev
```

`npm run dev` serves the UI on a Vite port and proxies `/api` to `127.0.0.1:4317`.

## What is included

- **Studio workspace:** collapse the side panels or view the 2D plan and 3D scene side by side. Pan the plan, zoom around a fixed point (− / +), or fit the whole apartment or selected room (All / Room).
- **Place furniture:** live snap guides show alignment and clearance in centimetres as you drag. The 3D scene keeps unchanged layers in place.
- **Explore in 3D:** smart cutaway lowers walls between you and the room as the camera moves. Choose a fixed 1.2 m cut or full walls instead. In walkthrough mode, pick a walkable spot on the mini-plan or move to stand up from a seat.
- **Review a wall:** edit furniture and electrical points on a Wall Elevation as seen from inside the room. Compare variants with a Before/After curtain: both views share one WebGL context and align pixel for pixel, with outlines marking differences.
- **Preview finishes and light:** colour and bump textures share a pattern that continues across wall segments at a consistent scale in metres. Window openings determine where daylight enters.
- **Review renovation decisions:** follow a guided tour with smooth camera flights to layout findings and room viewpoints. Preview four stages, from bare shell to furnished rooms.
- **Plan and estimate:** audit furniture access, plumbing slope, door swings, glare and storage. A seven-step roadmap links quantities to costs. Compare up to 20 variants and export a project (JSON), estimate (CSV), elevation (SVG) or printable work brief.
- **Work locally:** autosave to IndexedDB, undo edits, and import products from saved HTML or text. The built-in A2UI 1.0 advisor offers undoable actions offline; the local server also supports Codex, Claude Code, OpenCode, Gemini CLI and Ollama.

## AI Agent via CLI (A2UI 1.0)

You can invoke the renovation assistant directly from the terminal or connect your local AI CLIs in the **AI** tab when running locally (`npm start`):

```sh
npm run agent -- --list-providers
npm run agent -- --provider codex --prompt "Audit the floor plan and suggest a warm minimalist style" --project kvartira-project.json
npm run agent -- --provider claude --model sonnet --prompt "Fix bathroom door swing and suggest living room furniture" --json
npm run agent -- --provider opencode --prompt "Check TV glare and storage"
npm run agent -- --provider gemini --prompt "Compare renovation stages"
npm run agent -- --provider offline --prompt "Audit" --json
```

All CLI invocations run strictly without shell interpolation (`shell: false`), validate A2UI v1.0 component and action allowlists, and every UI action is undoable with `⌘Z`.

## Privacy

- The project is stored in IndexedDB in your browser.
- Exported JSON may contain uploaded photos and personal measurements. Treat it as private data.
- The optional product URL reader contacts only the URL you enter and the page's image URL. It is a local loopback service, not a proxy for arbitrary browsing.
- No analytics, accounts, or remote storage.

## Limits

- The demo geometry is approximate and is not a measured survey or construction drawing. Verify every dimension before purchase or construction.
- The 3D view is a visual approximation, not a photorealistic render.
- Collision checks use static furniture envelopes. They do not model door swing, human movement, appliance operation, or structural loads.
- Store import compatibility is best-effort. Some stores block requests, require JavaScript, or do not publish dimensions; manual input remains available.
- This is a planning tool, not engineering, electrical, or structural advice.

## Tests

```sh
npm test          # 249 app tests
npm run test:server # 67 server tests
npm run build
```

The public tree does not include the native macOS wrapper or the Node runtime used by the private build. It runs as a local web app.

## License

**PolyForm Noncommercial License 1.0.0** — free for personal, educational, and non-commercial use. Commercial use is prohibited without a separate written license from the copyright holder. See [LICENSE](LICENSE).
