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
| X                                          | Pass (to the teammate the arrows point at)                | Follow the ball carrier; tap twice quickly: standing tackle toward the arrows  |
| D                                          | High pass                                                 | Sliding tackle                                                                 |
| A (hold)                                   | Shoot (power bar charges)                                 | —                                                                              |
| W (hold)                                   | —                                                         | Keeper rushes the ball; goes back to goal on release or when your team wins it |
| Q                                          | —                                                         | Change player (to the teammate nearest the ball)                               |
| X / D with the ball in your keeper's hands | Throw to a teammate / kick long (must release within 6 s) |                                                                                |
| Esc / P / gamepad Start                    | Pause                                                     | Pause                                                                          |
| C during your team's goal celebration      | Celebration (the player you control)                      | —                                                                              |

Gamepad buttons are mapped in `CONFIG.input.gamepad`. The ball is gently "magnetised" to the
player controlling it: you gain control by picking up a nearby slow ball, intercepting a pass or
shot, or winning a tackle. A controlled ball can only be won back with a tackle: a **sliding
tackle** (D), or a **standing tackle** (X twice within 0.3 s), a short lunge with a slight crouch
toward the arrows that pokes the ball away and takes it (never a foul; `CONFIG.tackle`).

Passes are "magnetised" to teammates too: a pass or high pass goes to the teammate nearest the
direction of the arrows (or the way you face), within 40° either side, played ahead of them if
they're running, and struck just hard enough to reach them at an easy pace to control; with nobody to pass to, it's a soft pass that rolls about 9 m. A pass always leaves at least
3 m/s faster than you're running its way, so you never run onto your own pass
(`CONFIG.kick.pass`, `CONFIG.kick.assist`). A white ring
under a teammate shows who it would go to. With nobody that way, it goes along the arrows. Shots
always go at the goal you attack: the arrows choose the spot (pointing at the goal follows that
line; up/down picks that side), and a full-power shot can stray just wide of a post. Power
also sets the height: a light shot is a low drive, a full-power one arrives near the top of the
goal (`CONFIG.kick.shot`). Full power takes 0.72 s of holding A.

Shots aren't perfect: past about 9 m from goal the direction strays by up to 0.5° per extra metre
(10° at most) and the height by up to 25%, plus a little more at full power. Close-range shots
go where you aim; long shots often miss (`CONFIG.kick.shot.error`; deterministic, seeded by
where the shot is taken).

The ball is lively: it bounces off the ground, walls and posts like a rubber ball
(`CONFIG.ball`, `CONFIG.field`).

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
- **Red:** a foul on a player who is off the ball, or excessive force (≥ `redSeverity`) from a slide that wasn't aimed at the ball. The player is sent off for the rest of the match (a red marker on the team's scoreboard box): out of play at once, they walk off to the halfway line on the near touchline and fade away there.

A foul that knocks a player down or earns a card stops play (light contact plays on). The decision
(card and offender) shows in the ref zone, top right. Then (`CONFIG.setPiece`):

1. **Foul**, play freezes; **1 s** later the **whistle**. The ball goes on the spot: a **penalty**
   (painted spot) for a foul inside the defending team's area, otherwise a **free kick** where it
   happened.
2. The teams take up position: both keep their shape shifted toward the ball (the fouled team a
   little upfield, the other goal-side, keepers in goal), opponents back from the ball; at a
   penalty everyone but the taker and the keeper leaves the area. As soon as everyone is in
   place (5 s at most) comes a **short restart whistle**, with no further wait.
3. The taker has **12 s** to pass or shoot (a penalty can only be shot); out of time, it is
   kicked anyway. The power bar shows the time left. Until the kick the defending side may move,
   but no closer to the ball than **3 × the magnet's reach** (about 2.4 m; `opponentMagnets`).
   The clock is stopped throughout.

When it's your team's set piece you take it, in the **shooter's view** (behind the ball, looking at
the goal): the arrows are relative to that view (up is toward goal). The AI's set pieces stay in the
broadcast view.

AI defenders don't dive in at every chance: in range they decide to slide only now and then, and
wait `CONFIG.ai.slideCooldown` seconds between slides.

## Keepers

Inside their own penalty area keepers catch the ball in their hands (shots too hard to hold are
parried). You take over your keeper while they hold it: **X** throws it to a teammate, **D** kicks
it long. After 6 seconds it is kicked long automatically; the power bar shows the time left.
While a keeper has the ball in hand, opponents must leave that penalty area (anyone inside is
moved out to the nearest edge) and can't come back in until it's released.

## Main menu and modes

The game opens on the main menu (arrows / D-pad, Enter / X / gamepad A; Esc / B goes back).
**QUICK GAME** opens team selection: each team's logo on its third colour; pick your team (left)
and the opponent (right) with the arrows. With the keyboard, left/right change the highlighted team
and Enter moves on to the opponent, then NEXT. The next screen shows a player of each team in front
of its logo, with **KICK OFF**, **SETTINGS**, **KITS** and **BACK**. The last pick is remembered.

**KITS** shows both players full length with **HOME** / **AWAY** under each (left/right change
it, up/down pick the side); **APPLY** keeps the choice. Until you choose, the away team switches to
its away kit when the two shirts look alike. Teams made in Pitchside wear their logo on the left
chest.

**SETTINGS** (main menu, QUICK GAME, and the pause screen) has four switches, kept in localStorage
(`rabona-ball:settings`):

- **GAME MODE:** **5v5** (keeper + 4 outfield a side) or **3v3** (keeper, defender and forward),
  everyone you aren't controlling run by a simple AI; your control follows the ball to the nearest
  home outfielder. From the pause screen it applies from the next kick-off.
- **FOULS:** off, slide tackles into players play on (no free kicks or penalties).
- **CARDS:** off, fouls are still given but nobody is booked or sent off.
- **SOUND FX:** the whistle.

**QUIT TO MAIN MENU** on the pause screen comes back here. The build's version and commit show in the main menu's corner (`__APP_VERSION__`, set in `vite.config.ts`).

## Online

**ONLINE** on the main menu plays with friends, free and peer to peer: the host's browser runs the
match and the others connect to it directly (WebRTC data channels). [PeerJS](https://peerjs.com)'s
free public broker introduces the browsers and Google's public STUN server helps them through
home routers; there's no TURN relay, so a few strict networks (some corporate, mobile or VPN
connections) can't connect.

- **Nickname:** ONLINE asks for a nickname first (remembered for next time).
- **Host:** HOST opens a room with a short code and a link (`?room=CODE`; COPY LINK in the lobby).
- **Join:** type the code under JOIN a game, or open the link (it fills the code in; confirm your
  nickname and press JOIN).
- **Lobby:** laid out like QUICK GAME's team selection: the two teams (logo on the team colour,
  ◂ name ▸) with the players on each side, their ping and a ✓ when ready; in the middle the room
  code, the mode (3v3 or 5v5, the host's choice), READY / START MATCH and LEAVE. Click a team's
  panel to play for that side (a side holds as many humans as its squad, up to 6 in all; empty
  places are AI). Each side's first player picks its team with the arrows (the host can change
  both). Every player's My Player travels with them, so everyone sees everyone's player. The
  host's START MATCH unlocks when everyone is ready.
- **Playing:** several humans on a team each control their own player; control follows the ball
  but never onto a teammate another human controls (the first one takes the keeper when they have
  the ball in hand). Online the pause screen doesn't stop the match.
- **Drops:** a guest who drops is taken over by the AI and can rejoin with the same link (the same
  tab, or another tab in place of whoever dropped). If the host leaves, the match ends for
  everyone with a message.

Netcode (`client/net/`): the host is the only one running `stepMatch`, at the fixed 60 Hz, with
one input per human (`MatchState.controllers`). Guests send their input when it changes and at
least every 50 ms, numbered; the host feeds each guest's inputs to the sim one per step, so a quick
tap is never lost. The host sends compact snapshots 20 times a second (players, ball, score,
clock, set piece, stats, and the events since the last one: kicks, goals, fouls, whistles...).
Guests draw everyone about 100 ms behind the host, interpolating between snapshots; there's no
prediction yet (a guest's own player also moves ~100 ms + ping after the key). When the host's tab
is in the background, a Web Worker keeps the match ticking so guests don't freeze.

- `protocol.ts`: the message format (plain JSON, nothing PeerJS-specific), input and snapshot
  packing.
- `transport.ts`: the interface the rest uses (host a room, join one, send/receive on a link).
  `peer.ts` implements it with PeerJS; a WebSocket to a real server could implement the same.
  `local.ts` implements it between tabs of one browser (BroadcastChannel): add `?net=local` to the
  address in every tab to test without the network.
- `host.ts`, `guest.ts`: the lobby, inputs, snapshots, pings, drops and rejoins.
- `lobby.ts`: the ONLINE screens. `ticker.ts`: the hidden-tab ticker.

To test locally: run `npm run dev`, open `http://127.0.0.1:5173/?net=local`, host, and open the
room link in a second **window** (a background tab still works, but you can only play in the one
you see). Over the internet: `npm run build` and open the deployed site on two devices.

## Admin mode

Add `?admin` to the address (it's always on under `npm run dev`) and press the backquote key (`)
to show the admin panel:

- **Free roam:** start a match straight away (Solo: one player and a ball; 3v3; 5v5) with the
  clock stopped.
- **Set pieces:** a penalty or a free kick (edge of the box, 10 m left or right, long range, or
  where the ball is) for the home or away team. From Solo it switches to a 5v5 free roam first.
- **Match:** stop or run the clock, reset to kick-off, put the ball at your player's feet.

## My Player

**MY PLAYER** on the main menu opens the My Player screen, one
scrolling page: face presets, head and face (head shape, skin, brows, eyes and colour, nose, mouth),
hair (style, colour, facial hair), player details (name, shirt name — the last name if left empty;
printed on the back — number 1–99, nationality, position GK / DEF / MID / FWD) and style (boots,
celebration). Shape options show a drawn portrait of your face with that option. The preview on
the right shows the player in the current home kit; drag it to turn them. **Save my Player** stores it in
localStorage (`rabona-ball:my-player`, versioned JSON; `face` has the same fields as Kit Room's
`player.json`).

A saved My Player joins your team in every match: they take the formation slot for their position
(the only player in Solo, in admin free roam), wear their number (a teammate with the same number swaps), and the HUD
shows their name. They are built at runtime from the settings by `client/player/`, a TypeScript
port of Kit Room's sculpted body, face options and texture painter (`tools/kit-room.html`), with
the same joint names, so the usual animation works.

When your team scores, press **C** during the goal celebration (3 s) and the player you control,
usually the scorer, celebrates once in My Player's chosen style (arms up, knee slide, airplane or
point to the sky; arms up without a saved My Player). It is animation only; the sim never sees it.

## Teams

`public/assets/teams/` holds every team: CD Arenal, Real Altozano, UD Valdeluz, Racing Montesol,
CF Torrealba, SD Pinarejo, Atlético Miramar and CF Stabro (`index.json` lists their ids; the first
two play when no teams have been picked yet). Each `team.json` has the kit
(same fields as Kit Room's kit.json, so `kitFromTeamFile` reads it), a simple `logo.svg` and a
squad of 5 in formation order (keeper, defender, defender, midfielder, forward) with names,
numbers, nationality, faces and boots. Players are built at runtime with `lookForSquad` and
`BuiltPlayer`, so a team needs no .glb files. All of them can be picked in QUICK GAME
(`client/teams.ts`). To see every squad, run `npm run dev` and open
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
  Every colour (team and kit) is picked from a palette of the colours the teams use, grouped by
  hue (`PALETTE` in `client/pitchside.ts`), so new teams stay in the same family.
  The standard teams use the logos from the Figma team sheets (shape "Custom"), which Pitchside
  never redraws. Pick a shape to switch to a drawn logo, which updates live and is written on save.
- **Kit:** HOME / AWAY / GOALIE tabs, one kit at a time: pattern, sleeves and the shirt, second,
  shorts, socks and number colours (and names on the back). A team without a saved away kit gets
  the home colours swapped. Keepers wear the goalie kit.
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
numbers). The saving API (`tools/pitchside-api.ts`) only exists on the dev server. Every team,
CD Arenal and Real Altozano included, is a team file, so whatever you save here is what the game
plays (after a deploy, on the live site). The original Kit Room `.glb` packs of those two
(`public/assets/players/`) are only a fallback if the team files can't load.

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
  - `quick-game.ts`: QUICK GAME team selection, the teams-selected screen and KITS
  - `settings.ts`: SETTINGS (game mode, fouls, cards, sound)
  - `admin.ts`: the admin panel (`?admin`): free roam and set pieces
  - `net/`: ONLINE (see [Online](#online))
  - `lineup.ts`: My Players into the teams (offline and online)
  - `teams.ts`: every pickable team (from the team.json files)
  - `pitchside.ts`: Pitchside, the teams and players tool (`tools/pitchside.html`, dev server only)
  - `player/`: My Player built at runtime (Kit Room's body, face builder and texture painter, ported)
- `tools/kit-room.html`: Kit Room, the standalone tool that makes the player packs in `public/assets/players/`

Axes: +X along the pitch, +Z toward the camera, +Y up.
