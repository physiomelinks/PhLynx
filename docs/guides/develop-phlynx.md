# Developer Guide

**Requirements:** Node.js 20.19+ or 22.12+ (CI uses 24), and Yarn 4 via Corepack.

## Set up and run

```bash
git clone https://github.com/physiomelinks/phlynx.git
cd phlynx
corepack enable
yarn install
yarn dev
```

The app runs at http://localhost:5173. Simulation needs localhost or https.

## Common commands

| Command | Does |
| --- | --- |
| `yarn test:unit` | Unit tests (Vitest) |
| `yarn test:ui` | Browser tests (Playwright, Python) against `PHLYNX_BASE_URL` (default https://phlynx.com/) |
| `yarn build` | Production build to `dist/`; `yarn preview` serves it |
| `yarn app:dev` / `yarn app:build` | Desktop (Electron) app |
| `yarn update:docs:changelog` | Regenerate the [Change Log](../reference/change-log.md) from `changelogs/` |

Browser tests and screenshots need `pip install -r tests/requirements.txt` and `playwright install --with-deps chromium`.
Against a local `yarn dev`, restart it before a full test run: a dev server left running while files are edited can make tests time out.

Most browser tests load small synthetic models from `tests/resources/synthetic/` rather than real ones, so they stay quick on a busy machine. Each `<name>.cellml` there has a `<name>-workspace.json` the app made from it. After changing the CellML, start `yarn dev` and rebuild the workspaces:

```bash
PHLYNX_BASE_URL=http://localhost:5173/ python tests/playwright/build_synthetic_fixtures.py
```

## Simulate in an automated browser

In a browser driven by Playwright or another WebDriver tool, PhLynx turns its simulator off ("The simulator is turned off in this browser window"), so that `page.route` sees every request. To record or test simulations, opt in by setting `phlynx.isolateUnderAutomation` in local storage before the page loads:

```python
context.add_init_script("localStorage.setItem('phlynx.isolateUnderAutomation', 'true')")
page = context.new_page()
page.goto("https://phlynx.com/")
```

The page then reloads once, after a few seconds, to set up the simulator. From then on requests go through a service worker, which `page.route` can't intercept. The setting works on phlynx.com and staging as well as a local server.

To regenerate the docs images, start `yarn dev`, then run:

```bash
PHLYNX_BASE_URL=http://localhost:5173/ yarn docs:screenshots
```

Open pull requests against `main` on [physiomelinks/phlynx](https://github.com/physiomelinks/phlynx), one branch per PR.
