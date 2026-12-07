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

## Controls

| Key                                        | Your team has the ball (or it's loose)                    | Opponent has the ball                                                          |
| ------------------------------------------ | --------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Arrows / left stick                        | Move                                                      | Move                                                                           |
| E                                          | Sprint                                                    | Sprint                                                                         |
| X                                          | Pass                                                      | Follow the ball carrier                                                        |
| D                                          | High pass                                                 | Sliding tackle                                                                 |
| A (hold)                                   | Shoot (power bar charges)                                 | —                                                                              |
| W (hold)                                   | —                                                         | Keeper rushes the ball; goes back to goal on release or when your team wins it |
| Q                                          | —                                                         | Change player (to the teammate nearest the ball)                               |
| X / D with the ball in your keeper's hands | Throw to a teammate / kick long (must release within 6 s) |                                                                                |
| Esc / P / gamepad Start                    | Pause                                                     | Pause                                                                          |
| C during your team's goal celebration      | My Player's celebration                                   | —                                                                              |

Gamepad buttons are mapped in `CONFIG.input.gamepad`. The ball is gently "magnetised" to the
player controlling it: you gain control by picking up a nearby slow ball, intercepting a pass or
shot, or winning a sliding tackle. A controlled ball can only be won back with a tackle.

Passes and high passes go exactly where the arrows point (straight ahead with no arrows). Shots
always go at the goal you attack: the arrows choose the spot (pointing at the goal follows that
line; up/down picks that side), and a full-power shot can stray just wide of a post. Power
also sets the height: a light shot is a low drive, a full-power one arrives near the top of the
goal, from any distance (`CONFIG.kick.shot`). Full power takes 0.72 s of holding A.

## Final whistle

When the clock hits 00:00, full time is called straight away, unless a team won the ball in the
last 5 seconds and still has it. Then play goes on (a **+1** box appears under the clock from the
last second) until that attack is
**defended** (the other team touches the ball) or **finished** (a shot goes in or is resolved),
for at most 15 seconds. A goal from the final attack counts and the match ends without a kickoff.
Tunable in `CONFIG.match.finalAttack`.

## Fouls and cards

A slide that hits an opponent before it has played the ball is a foul (`shared/foul.ts`, tuning in
`CONFIG.foul`). Severity is the closing speed × a direction factor (behind 1.6, side 1.2, front 1.0).

- Light contact: the player stumbles and loses pace. No card.
- Harder contact knocks the player down. The harder the hit, the longer they stay down, and they lose the ball.
- **Yellow:** a foul that knocks a player down, with severity ≥ `yellowSeverity`. A second yellow is a red.
- **Red:** a foul on a player who is off the ball, or excessive force (≥ `redSeverity`) from a slide that wasn't aimed at the ball. The player is sent off for the rest of the match (a red marker on the team's scoreboard box).

A foul that knocks a player down or earns a card stops play (light contact plays on). The decision
(card and offender) shows in the ref zone, top right. Then (`CONFIG.setPiece`):

1. **Foul**, play freezes; **1 s** later the **whistle**. The ball goes on the spot: a **penalty**
   (painted spot) for a foul inside the defending team's area, otherwise a **free kick** where it
   happened.
2. **At least 5 s** while the teams take up position: both keep their shape shifted toward the
   ball (the fouled team a little upfield, the other goal-side, keepers in goal), opponents 4 m
   back; at a penalty everyone but the taker and the keeper leaves the area.
3. **Restart whistle**: the taker has **12 s** to pass or shoot (a penalty can only be shot); out
   of time, it is kicked anyway. The power bar shows the time left. The clock is stopped
   throughout.

When it's your team's set piece you take it, in the **shooter's view** (behind the ball, looking at
the goal): the arrows are relative to that view (up is toward goal). The AI's set pieces stay in the
broadcast view.

AI defenders don't dive in at every chance: in range they decide to slide only now and then, and
wait `CONFIG.ai.slideCooldown` seconds between slides.

## Keepers

Inside their own penalty area keepers catch the ball in their hands (shots too hard to hold are
parried). You take over your keeper while they hold it: **X** throws it to a teammate, **D** kicks
it long. After 6 seconds it is kicked long automatically; the power bar shows the time left.

## Main menu and modes

The game opens on the main menu (arrows / D-pad, Enter / X / gamepad A; Esc / B goes back).
**QUICK GAME** opens team selection: pick your team (left) and the opponent (right) with the
arrows. With the keyboard, left/right change the highlighted team and Enter moves on to the
opponent, then NEXT. The next screen shows the two teams with **KICK OFF**, **MODE**,
**SETTINGS**, **KITS** (the Customize screen) and **BACK**. The last pick is remembered.
**SETTINGS** (also on the main menu) picks the mode: **5v5** (keeper + 4 outfield a side,
everyone you aren't controlling run by a simple AI; your control follows the ball to the nearest
home outfielder) or **Solo** (one player and a ball, for practice). ONLINE is not available yet.
**QUIT TO MAIN MENU** on the pause screen comes back here.

## My Player

**CUSTOMIZE** on the main menu opens My Player, one
scrolling page: face presets, head and face (head shape, skin, brows, eyes and colour, nose, mouth),
hair (style, colour, facial hair), player details (name, shirt name — the last name if left empty;
printed on the back — number 1–99, nationality, position GK / DEF / MID / FWD) and style (boots,
celebration). Shape options show a drawn portrait of your face with that option. The preview on
the right shows the player in the current home kit; drag it to turn them. **Save my Player** stores it in
localStorage (`rabona-ball:my-player`, versioned JSON; `face` has the same fields as Kit Room's
`player.json`).

A saved My Player joins your team in every match: they take the formation slot for their position
(the only player in Solo), wear their number (a teammate with the same number swaps), and the HUD
shows their name. They are built at runtime from the settings by `client/player/`, a TypeScript
port of Kit Room's sculpted body, face options and texture painter (`tools/kit-room.html`), with
the same joint names, so the usual animation works. Everyone else keeps their Kit Room pack.

When your team scores, press **C** during the goal celebration to play My Player's celebration
once (arms up, knee slide, airplane or point to the sky). It is animation only; the sim never
sees it.

## Teams

`public/assets/teams/` holds five more teams: UD Valdeluz, Racing Montesol, CF Torrealba,
SD Pinarejo and Atlético Miramar (`index.json` lists their ids). Each `team.json` has the kit
(same fields as Kit Room's kit.json, so `kitFromTeamFile` reads it), a simple `logo.svg` and a
squad of 5 in formation order (keeper, defender, defender, midfielder, forward) with names,
numbers, nationality, faces and boots. Players are built at runtime with `lookForSquad` and
`BuiltPlayer`, so a team needs no .glb files. They can be picked in QUICK GAME alongside
CD Arenal and Real Altozano (`client/teams.ts`). To see every squad, run `npm run dev` and open
`/tools/teams.html`.

## CI and demo deploys

- `.github/workflows/ci.yml` runs `npm run check` and `npm run build` on every PR and push to `main`.
- `.github/workflows/deploy.yml` publishes `dist/` to GitHub Pages on every push to `main`
  (Settings → Pages → Source: **GitHub Actions**). The build uses relative asset paths, so
  `dist/` can also be zipped and uploaded to itch.io as an HTML game.

## Architecture rules (enforced by ESLint)

`shared/` may not import `three` or anything from `client/`, touch browser globals,
or use `Math.random` / `Date.now`, so the sim stays deterministic and can later run on a server.

## Pitchside (internal tool)

Pitchside is the teams and players tool. Run `npm run dev` and open `/tools/pitchside.html`. It
has two tabs:

- **Teams:** every team in `public/assets/teams/` (logo, name, abbreviation and the team's forward
  in the home kit). Click a team to edit it, use **Add new** for a new one, and the ⋮ menu to
  edit, duplicate or delete.
- **Players:** every player, team by team. Click a player to edit them, use **Add new** for a new
  player, and the ⋮ menu to edit or delete.

The team editor:

- **Details:** name, abbreviation (3 letters, shown on the HUD) and the folder id (fixed once
  saved).
- **Identity:** the three team colours (the first is the HUD colour), the logo shape and symbol.
  The standard teams use the logos from the Figma team sheets (shape "Custom"), which Pitchside
  never redraws. Pick a shape to switch to a drawn logo, which updates live and is written on save.
- **Kit:** the home, away and goalie kits: pattern, sleeves and the shirt, second, shorts, socks
  and number colours (and names on the back). The away team wears its away kit when its home shirt
  looks too much like the home team's; keepers wear the goalie kit.
- **Squad:** the order (the first five play: keeper, defender, defender, midfielder, forward; the
  rest are reserves), removing players and adding new ones. Click a player to open them in the
  player editor.

The player editor: details (first and last name, shirt name, number, position, nationality and
team; a new team moves them there on save) and style (boots, face presets, a random face and every
face option).

In both editors, the 3D preview on the right shows the player in the kit you're editing (or pick
Home, Away or Goalie under it); drag to turn. **Undo** steps back through your changes, and
**Save** (or Cmd/Ctrl+S) writes the files.

Save writes `<id>/team.json` (and `logo.svg`) and adds new teams to `index.json`; delete removes the
folder. Warnings flag teams the game can't use (fewer than five players, no keeper first, repeated
numbers). The saving API (`tools/pitchside-api.ts`) only exists on the dev server. CD Arenal and
Real Altozano are Kit Room `.glb` packs, so they are made in Kit Room rather than here.

## Layout

- `shared/`: pure TypeScript match simulation. No DOM or Three.js; `shared/tsconfig.json` compiles it without the DOM lib to enforce that.
  - `config.ts`: **every tuning value** (sim, field, ball, player, kick, camera, render, input)
  - `sim.ts`: `createMatch` / `stepMatch(state, input, dt)`: fixed-step, deterministic
  - `ball.ts`: gravity, quadratic air drag, rolling friction, bounces, walls, goal nets, posts
  - `player.ts`: movement, sprint, pass / high pass / charged shot, sliding tackle
  - `control.ts`: ball ownership and the dribble magnet
  - `ai.ts`: 5v5 sandbox AI (drives the same inputs a human does)
- `client/`: Three.js renderer. Runs the sim at 60 Hz with an accumulator and interpolates between the previous and current states.
  - `camera.ts`: side-on broadcast camera following the ball with exponential smoothing
  - `input.ts`: keyboard + Gamepad API (standard mapping)
  - `hud.ts`: HUD overlay implemented from the Figma "GAME" frame and power bar states
  - `customize.ts`: the Customization / My Player screen and its 3D preview
  - `quick-game.ts`: QUICK GAME team selection and the teams-selected screen
  - `teams.ts`: every pickable team (the .glb pack teams and the team.json teams)
  - `pitchside.ts`: Pitchside, the teams and players tool (`tools/pitchside.html`, dev server only)
  - `player/`: My Player built at runtime (Kit Room's body, face builder and texture painter, ported)
- `tools/kit-room.html`: Kit Room, the standalone tool that makes the player packs in `public/assets/players/`

Axes: +X along the pitch, +Z toward the camera, +Y up.
