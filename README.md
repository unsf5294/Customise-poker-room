# Poker Room

A private, PokerNow-style poker room for playing with friends, including friends in mainland China.
The host shares a player link, approves seats, controls every chip change, and has an admin view with every player's cards for streaming.

## Status

- **M1 engine — done.** No Limit Hold'em and PLO (4 and 5 card) rules:
  - **Betting:** blinds, antes, UTG straddle, minimum raises, short all-ins that don't reopen betting, and pot-limit for PLO.
  - **Pots:** side pots, odd-chip splits, and uncalled bets returned.
  - **Table options:** bomb pots and run it twice.
  - **Helpers:** 7-2 bounty, the stand up game, hand names in English and 中文, and win-chance (equity) calculation.
- **M2 server and rooms — done.** Fastify + Socket.IO + SQLite (Node's built-in `node:sqlite`):
  - **Games:** the host creates a game with the host password and gets a player link and an admin link.
  - **Seats:** players ask for a seat (for the default buy-in); the host approves (optionally with a different amount) or rejects. Players never change their own chips: top-ups and cuts are the host's **Set** stack.
  - **Reconnecting:** a seat token saved in the browser brings a player back to the same seat.
  - **Host controls:** start, pause/resume (the clock freezes), table settings (apply next hand), set any stack, sit a player out, kick.
  - **Clock:** action timer, then the player's time bank, then auto check/fold and the player is sat out.
  - **Privacy:** each viewer gets their own view; players never receive other players' hole cards until they are shown. The host view has every card.
  - **Saving:** the room is saved after every change. If the server restarts mid-hand, that hand is cancelled, stacks go back to before it, and the game waits paused for the host.
  - **Also:** chat, spectators, ledger with CSV export, full hand history (host only), run it twice vote with a 15-second clock.
- **M3 player screen — done.** React + Vite, served by the same server:
  - **Start page** (`/`): players open the practice game; the host signs in once with the host password and gets every game on the server as a card (status, players, hands, last activity) with Open admin view, Copy player link, Ledger CSV and Close, plus **New game**.
  - **Practice game** (`/practice`): a private 3-seat table against 2 basic-strategy bots that runs entirely in the browser (the same game rules and table screen), so players can check their device without using the server.
  - **Table:** oval table for 2-10 seats with you at the bottom, cards, bets, pots and side pots, board (two boards when run twice), dealer button, action clock (green, then red for the time bank), winners and hand names.
  - **Betting:** fold / check / call, bet or raise with a slider, typed amount and Min, ½ pot, ¾ pot, Pot and All in buttons. Keys: F, C, R.
  - **Seat controls:** ask for a seat, cancel, sit out / I'm back, stand up, show cards after a hand, run it twice vote.
  - **Side panel:** chat and a hand log, in English or 中文 (server messages too).
  - **Other:** sounds made in the browser (no audio files), 4-color deck, "Your turn" in the tab title, phone layout with the betting bar fixed at the bottom.
  - **Admin link:** the same table showing every card, plus a basic host panel (player link, start / pause, approve seat requests). The key is moved out of the address bar into the browser's storage so it does not show on stream.
- **M4 admin console — done.** On the admin link:
  - **Win chances:** every live player's chance to win, updated each street (exact from the flop on, simulated before it), worked out in the browser in a background worker. Shown on the seats; the leader is gold.
  - **Players tab:** each seated player's status, set any stack (applied after the hand if they are in one), refill time banks (one or all), sit out / sit in, remove.
  - **Settings tab:** game, blinds, ante, seats, seconds per action, time bank, default buy-in, run it twice. Changes apply from the next hand; the running hand keeps its own blinds.
  - **Ledger tab:** buy-in, cash-out, stack and net per player, totals, CSV download.
  - **History tab:** every hand with each player's result; open one to see all hole cards, the board(s), hand names and the full log.
  - **Stream view:** just the table with every card and win chances, sized to the window. Open `/admin/<id>?stream=1` (for an OBS browser source) or use the button; Esc leaves it.
- **M5 table extras — done.** Each one is switched on in the admin Settings tab:
  - **Straddle:** players tick "Straddle when UTG"; when the table allows it, the player under the gun posts 2x the big blind and gets the last word preflop.
  - **Bomb pot:** every N hands, or when the host presses "Bomb pot next hand". Everyone puts in the set number of big blinds and play starts on the flop.
  - **7-2 bounty:** winning a pot with 7-2 and showing it (automatic at showdown, or the Show cards button after everyone folds) collects the set amount from every other player dealt in. Paid once per hand.
  - **Stand up game:** everyone starts "standing"; winning a pot (or a share) sits you down. The last one standing pays the set amount to each other player, then everyone stands again. Seats show a "Standing" tag.
- **M6 PLO — done.** 4-card and 5-card Pot Limit Omaha play in the room: pot-limit raises, Omaha hand names, win chances, and fanned cards with a small suit under each rank so every card stays readable.
- **Sit & Go tournaments — done.** Pick "Sit & Go tournament" when creating the game (or in Settings before anyone sits down):
  - **Registration:** entry is free (chips only): players ask for a seat and get the fixed starting stack.
  - **Blind levels:** a fixed structure: 3-minute levels from 10/20 to 75/150 with a big blind ante from 15/30/30, then 150/300/300 for 20 minutes, then 300/600/600 for the rest of the game. The big blind ante is dead money in the main pot. The level clock stops while the game is paused, and a new level starts with the next hand.
  - **During play:** players who are away are still dealt in and fold, as in any tournament. No rebuys or cashing out. Removing a player knocks them out.
  - **Finish:** knocked-out players get their place (the bigger stack at the start of the hand finishes higher when two go out together). The tournament bar shows the level, blinds, countdown, next level and players left, then the final places.
- **M7 deployment — done.** See **[DEPLOY.md](DEPLOY.md)**: rent a Hong Kong server, point a domain at it, run one PowerShell command (`deploy/push.ps1`). It sets up Node, Caddy (automatic HTTPS), a locked-down service, nightly backups and a firewall.

## Commands

```
npm install
npm test          # engine tests + 12,000-hand random bot simulation
npm run typecheck
npm run build     # build the web app into dist/
npm start         # server + web app on http://127.0.0.1:3000
npm run dev       # development: web app with live reload on :5173, server on :3000
```

Open http://127.0.0.1:3000, enter the host password, and create a game.

### Server settings

Set these as environment variables or in a `.env` file:

| Variable | Default | |
|---|---|---|
| `PORT` | 3000 | |
| `HOST` | 127.0.0.1 | Caddy in front handles HTTPS. Use 0.0.0.0 to test from other devices on your network. |
| `HOST_PASSWORD` | random, printed at start | Needed to create games. |
| `DATA_DIR` | ./data | Where the SQLite database is kept. |
| `FELT_TITLE` | placeholder | Big title printed across the top of the felt. |
| `FELT_LOGO` | placeholder | Path to an image (PNG, JPG, WebP, SVG) shown before the title, or `none` for no image. |
| `ROOM_NAME` | placeholder | Small name printed at the bottom of the felt, next to the spade mark. |

Until the three branding settings are set, the felt shows placeholders ("LOGO", "YOUR TITLE HERE", "YOUR ROOM"), so the code itself carries no branding.

### Links

- Player link: `/g/<gameId>`
- Admin link: `/admin/<gameId>?key=<adminKey>`. Keep it secret; anyone with it controls the game and sees every card. The key is hidden in server logs, and pages send no referrer.
- Host-only data: `GET /api/games/<id>/hands`, `/api/games/<id>/hands/<n>`, `/api/games/<id>/ledger.csv` with the key in `?key=` or an `x-admin-key` header.

## Layout

- `src/engine/` — pure game logic (no I/O), shared by the server and the browser
  - `cards.ts` — deck and secure shuffle
  - `evaluate.ts` — hand evaluator (Hold'em and Omaha)
  - `names.ts` — hand names in English and 中文
  - `pots.ts` — side pots and odd-chip splits
  - `hand.ts` — one hand as a state machine
  - `extras.ts` — 7-2 bounty and stand up game
  - `equity.ts` — win chances
- `src/shared/protocol.ts` — settings, what each viewer is sent, error messages in English and 中文
- `src/server/` — the server
  - `room.ts` — one game: seats, requests, chips, ledger, the hand loop and its clocks
  - `view.ts` — builds each viewer's view (the only place hole cards leave the server)
  - `tournament.ts` — blind level by clock, prizes, finishing places
  - `store.ts` — SQLite: games and hand history
  - `app.ts` — HTTP routes and Socket.IO events
  - `index.ts` — starts the server
- `src/web/` — the browser app
  - `App.tsx` — picks the page from the address (start page, player link, admin link)
  - `Game.tsx` — a game page; `Table.tsx` — the table; `Controls.tsx` — betting and seat controls
  - `Side.tsx` — chat, hand log and the basic host panel; `Home.tsx` — start page
  - `Console.tsx` — host console (players, settings, ledger, history); `useEquity.ts` + `equityWorker.ts` — live win chances
  - `Tourney.tsx` — tournament bar and results
  - `useGame.ts` — socket connection; `i18n.tsx` — English / 中文; `log.ts` — hand log lines; `sounds.ts`
- `deploy/` — server setup: `setup.sh` (first install), `update.sh`, `push.ps1` (upload from Windows), `Caddyfile`, systemd service and nightly backup timer, `backup.mjs`
- `tests/` — vitest tests
  - `room.test.ts` — seats, clocks, pause, restart, plus 300 bot hands checking every view for leaked cards
  - `server.test.ts` — real sockets end to end, long-polling, restart from disk
  - `tests/fixtures/hands.json` — 5,000 hands scored by an independent Python evaluator (`tests/reference/`)

## Rules notes

- **Button:** moves one occupied seat each hand. Heads-up, the button posts the small blind and acts first before the flop.
- **Short all-ins:** an all-in raise smaller than a full raise does not let players who already acted re-raise. Several short all-ins that add up to a full raise do reopen the betting.
- **Run it twice:** needs a "yes" from every player still in the hand. One "no", or the vote clock running out, means it runs once.
- **7-2 bounty:** any 7 and 2, suited or not (Hold'em only), and only once it is shown.
- **Table settings changed mid-hand** apply from the next hand; the running hand keeps its own blinds and game.
- **Tournament ties:** when two players are knocked out in the same hand, the one who started the hand with more chips finishes higher.

## License

MIT. See [LICENSE](LICENSE). Chips only: this app never handles real money.
