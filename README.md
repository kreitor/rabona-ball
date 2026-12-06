# Rabona Ball

Vite + TypeScript + Three.js cage football prototype.

Requires Node 20.19+ (see `.nvmrc`).

```
npm install
npm run dev        # http://localhost:5173
npm run dev:host   # also reachable from phones/other machines on your LAN
npm test           # headless sim tests (vitest)
npm run check      # typecheck + lint + format check + tests (what CI runs)
npm run format     # apply Prettier
npm run build      # production bundle in dist/
```

## CI and demo deploys

- `.github/workflows/ci.yml` runs `npm run check` and `npm run build` on every PR and push to `main`.
- `.github/workflows/deploy.yml` publishes `dist/` to GitHub Pages on every push to `main`
  (Settings → Pages → Source: **GitHub Actions**). The build uses relative asset paths, so
  `dist/` can also be zipped and uploaded to itch.io as an HTML game.

## Architecture rules (enforced by ESLint)

`shared/` may not import `three` or anything from `client/`, touch browser globals,
or use `Math.random` / `Date.now`, so the sim stays deterministic and can later run on a server.

## Layout

- `shared/`: pure TypeScript match simulation. No DOM or Three.js; `shared/tsconfig.json` compiles it without the DOM lib to enforce that.
  - `config.ts`: **every tuning value** (sim, field, ball, player, kick, camera, render, input)
  - `sim.ts`: `createMatch` / `stepMatch(state, input, dt)`: fixed-step, deterministic
  - `ball.ts`: gravity, quadratic air drag, rolling friction, bounces, walls, goal nets, posts
  - `player.ts`: capsule movement, tap-to-pass / hold-to-shoot kick
- `client/`: Three.js renderer. Runs the sim at 60 Hz with an accumulator and interpolates between the previous and current states.
  - `camera.ts`: side-on broadcast camera following the ball with exponential smoothing
  - `input.ts`: keyboard + Gamepad API (standard mapping)

Axes: +X along the pitch, +Z toward the camera, +Y up.
