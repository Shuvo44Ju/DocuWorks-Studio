# DocuWorks Studio

A single-page workspace of document and procurement tools, built as plain
HTML/CSS/JS and served from GitHub Pages. An optional Cloudflare Worker adds
an AI agent and a download proxy on the same origin.

## What is in here

| Page | Tool | What it does |
| --- | --- | --- |
| `index.html` | Workspace | Home screen, tool search, compact-density toggle |
| `scan.html` | Document Scanner | Camera/upload capture, page cleanup, PDF export |
| `cs.html` | URS → CS Maker | Reads a URS PDF/DOCX (with local OCR fallback) and builds a Control Specification workbook |
| `ink-saver.html` | PDF Optimizer | Flattens backgrounds and cleans pages to cut ink use |
| `project360.html` | Project 360 | Natural-language building concepts rendered as a rotatable 3D preview |
| `price-reduction.html` | Price Reduction Tool | Strips and reviews prices in quotation PDFs |
| `projectflow.html` | ProjectFlow Gantt | Turns an Excel tracker into a Gantt chart |
| `tsd-comparison.html` | TSD Comparison | Compares procurement workbooks by department, order value and currency |

### Backend

- `worker.js` — Cloudflare Worker entry point. Routes `/api/assistant` and
  `/api/download`, and serves everything else from static assets.
- `functions/api/assistant.js` — the AI endpoint. Talks to Cloudflare Workers
  AI, enforces an origin allow-list, and validates every tool call against a
  per-page allow-list before returning it to the browser.
- `agent-tools.js` — the browser-side allow-list of actions the agent may
  perform, with an approval step for anything that processes or exports a file.
- `ai-assistant.js` — the chat panel injected into every tool page.
- `server.py` — an optional local-only helper that serves `projectflow.html`
  with data parsed from an Excel tracker.

## Running locally

There is no build step. Serve the repository root over HTTP:

```sh
python3 -m http.server 8000
# open http://127.0.0.1:8000
```

The AI panel calls the deployed Worker, so it works locally without extra
setup. To run the AI backend locally you need Wrangler and a Cloudflare
account with Workers AI enabled:

```sh
npx wrangler dev
```

### ProjectFlow helper

```sh
pip install openpyxl
python server.py tracker.xlsx            # http://127.0.0.1:8000
python server.py tracker.xlsx --port 9000
python server.py tracker.xlsx --export gantt.html
```

The server binds to `127.0.0.1` by default. Pass `--host 0.0.0.0` only if you
intend to expose it, since it serves whatever workbook you point it at.

## Tests

The regression suite uses the Node test runner; there is no `npm install`.

```sh
node --test .github/tests/*.cjs
node --check worker.js
node --check agent-tools.js
node --check ai-assistant.js
```

`.github/tests/project360.spec.cjs` is a Playwright spec and needs a browser,
so it is not part of the default run.

## Deploying

- **Pages** — GitHub Pages serves `main` directly; pushing to `main` publishes
  the site.
- **Worker** — `.github/workflows/deploy-cloudflare-worker.yml` deploys on
  changes to `worker.js`, `wrangler.jsonc`, `.assetsignore` or
  `functions/api/assistant.js`. It needs `CLOUDFLARE_API_TOKEN` and
  `CLOUDFLARE_ACCOUNT_ID` repository secrets; without them it skips the deploy
  and only runs the live health checks.
- **Assets** — `wrangler.jsonc` serves the repository root as static assets.
  Generated or local-only files are excluded through `.assetsignore`.

## Security notes

- `/api/download` fetches a caller-supplied URL. `isPrivateHost()` in
  `worker.js` classifies the destination by decoding it to bytes and rejects
  loopback, private, link-local, carrier-grade-NAT and cloud-metadata ranges,
  including IPv4 addresses embedded in IPv6 forms. Covered by
  `.github/tests/ssrf.test.cjs`.
- `/api/assistant` accepts requests only from the two GitHub Pages origins and
  the Worker's own host.
- Tools that process or export a file always pause for explicit user approval.

## License

No license file is present in this repository.
