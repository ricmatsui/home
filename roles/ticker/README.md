# Ticker

A single-purpose web app for clearing [Donetick](https://donetick.com/) chores.
It lists what is overdue or due within the next 24 hours and gives each row a
Done button. Live at `https://ticker.<domain>` behind a login, and again at
`https://kitchen-ticker.<domain>` — the same image, deployed as a public board
and nothing else, for the tablet on the kitchen wall.

It is deliberately not a second Donetick UI. If you are about to add chore
creation, editing, snoozing, or a second axis of filtering, stop and
reconsider — Donetick already does all of that, and this app exists because
that UI is more than you want in your hand while walking around the house.

## Scope

In scope: list chores overdue or due within the next 24 hours, mark one done,
credit that completion to a member of the household, refresh manually, cross
off what was completed elsewhere, reload once the local date turns over, hide the chores Donetick marks private, leave
out the chores Donetick will not accept a completion for yet, mark the ones
falling tomorrow rather than today, show a chore's description underneath it
when it has one, refuse a completion whose chore has moved on since the board
was drawn.

Out of scope, on purpose: undo, creating/editing chores, anything due further
out, picking up new chores between refreshes, signing in as a person, offline
support, notifications.

The one automatic refresh is the day rollover. The poll described under
**Catching up with other devices** is not a refresh: it never redraws the list.
Every
time claim on the board — the rolling window, "in 3 hours", the tomorrow badge
— is measured from the moment of the last fetch, and this app runs on a wall
tablet nobody reloads, so left alone overnight it keeps rendering yesterday's
board: chores badged *tomorrow* that are now due today, a window anchored to a
date that has passed. `useDayRollover` watches the local calendar date on a
ten-minute tick and reloads the page the first time it changes.

It watches the date rather than scheduling a timer for midnight. A single long
timer is wrong as soon as the tablet sleeps, the clock steps, or DST makes the
day 23 or 25 hours long, and it is wrong silently. Comparing dates is
self-correcting: whatever happened overnight, the first tick that reports a
different date fires, and a date that has not changed never does. It reloads
rather than re-fetching because the rollover is also the only chance a tablet
nobody touches gets to pick up a deployed build.

The 24-hour window is rolling, and it is the whole time filter — no "due soon"
section, no grouping. Priority is the primary sort key and due time only breaks
ties, so a P1 due in twenty hours sits above an unprioritised chore that is
three months late. That is deliberate: the board answers "what should I do
next", not "what is most overdue". Donetick's priority `0` means *unset*, not
*urgent*, so it sorts last.

Inside that window a chore can still be untappable. A chore may carry a
`completionWindow`, and Donetick refuses a completion made earlier than
`nextDueDate` minus that many hours — so without a filter the board offers a
Done button that can only come back an error. `filterDue` drops those alongside
the inactive ones. That is not a second axis of filtering but part of what
"due" means here: this board exists to be tapped, and a row you cannot tap is
not an answer to "what should I do next".

That filter is deliberately silent — no hidden count, no greyed-out row. It is
a property of the chore rather than a choice the reader made, so unlike the
Public toggle it does not change what an empty list means. The inline error
stays as the backstop, because the browser's clock and Donetick's can disagree;
the filter removes the ordinary case, it does not replace the check.

The one filter the reader controls is the **Public** toggle in the header,
which drops the chores Donetick marks `isPrivate`. The board gets read by
whoever walks past
it, and that is the whole reason it exists: hand it to someone or hang it in
the hall without the private chores on show. It filters what has already been
fetched, so toggling it costs no round trip, and it never changes what a
completion does. The preference is kept in `localStorage` under
`ticker.public-only` — a wall tablet in a kiosk profile can refuse storage, so
both reads and writes are guarded and the filter simply forgets itself rather
than taking the board down.

On the kitchen deployment the filter is not a preference at all. It is held on
and the toggle is not rendered, because a board hanging in a room with no login
in front of it has no business offering a way to the household's private
chores, and a control that cannot change anything is worse than no control. The
lock beats anything left in `localStorage`: a tablet that ran the ordinary
board before the kitchen one existed still has a preference sitting in storage,
and it does not get a vote. See **Deployment** for the flag that sets it.

The empty list has to say which filter emptied it: "Nothing due" and "Nothing
public due" are different facts, and only the second one is true when a private
chore is sitting hidden behind the toggle.

## Who did it

Done is two taps when the Public filter is on and more than one person is
configured — so always, on the kitchen board, which is locked to public.
Crediting a completion is a question about the household, and the unfiltered
board is somebody looking at their own chores, where the second tap would only
ever name the person already holding the device. The first tap replaces the
row's name and due line with a button per person; the second sends the
completion with `completedBy`, so Donetick credits it to them instead of to the
user the API key belongs to. The finished row then reads `Done · John` in
place of its due time — with no undo and no cancel, that line is the only
chance to notice a completion went to the wrong person.

There is no cancel by choice. A mis-tap leaves the row asking until someone
answers it, and Refresh clears it along with every other row's state. Nothing
has been sent to Donetick at that point.

The roster is `VITE_TICKER_USERS`, JSON, read at build time:

```json
[{"name": "Jane", "id": 1}, {"name": "John", "id": 2}]
```

Each `id` is that person's Donetick `userId`. Fewer than two people
means no picker at all — Done stays a single tap and the completion goes out
unattributed, exactly as the board behaved before any of this existed. That is
also the fallback for a variable that is missing or malformed, which is why
`parseUsers` drops what it cannot read instead of throwing: a typo in a deploy
should cost the attribution, not the board.

This works only because the API key belongs to a circle **admin or manager**.
Donetick rejects `completedBy` from anyone else with a 403, and it accepts only
people inside the key owner's own circle.

## Completing from a board that has gone stale

This app runs on a wall tablet nobody reloads, and the only automatic refresh
is the day rollover. The poll below shrinks the gap to five minutes, but only
for chores it can confirm, and a tap can land inside those five minutes. So the board on screen can be hours old, and in that time
somebody else — in Donetick, or on a phone looking at this same app — may have
already cleared a chore. Donetick then rolls the chore forward to its next
occurrence, and a tap on the stale row completes *that* one: the chore is
ticked off twice and the next cycle is silently consumed. Nothing on the board
shows it happened.

So a completion states the due date it believes the chore has, and
`completeChore` reads the chore back and refuses if that has changed. It
compares instants rather than strings, because Donetick may serialise the same
moment differently between two reads and a due date that only *looks* different
is not a chore that changed. A due date that appeared or vanished counts as
changed too.

**The check sits inside the queue slot, not at the call.** Completions are
serialised, so a tap can wait behind a slow one for up to the full 60s timeout
— and a check made when the tap arrived would have aged by exactly that much
before the POST it guards went out. Read and POST are one slot, never
interleaved with another tap's pair. This is the one read that is queued;
`getChores` stays outside it, because a refresh has no reason to sit behind a
completion.

**It narrows the window; it does not close it.** Donetick has no conditional
completion — no ETag, no compare-and-set — so a chore can still change in the
gap between the read and the POST that follows it. What this removes is the
hours-wide window, which is the one that actually happens. Do not describe it
as making double completion impossible.

A refusal is one row's problem, so it lands inline on that row through the
existing error path — not in the banner, which blocks the whole board. The rest
of the list stays tappable, and the queue does not wedge on a refused slot.
There is deliberately no auto-refresh and no retry: refreshing would clear
every other row's state along with the error, and retrying is the thing this
guard exists to prevent. The next poll settles the row once it can tell what
happened: crossed off if the chore was completed, or moved if not.

## Catching up with other devices

Every five minutes, and the moment the page becomes visible again, the board
re-reads the chore list and compares it with what it drew. It never swaps the
list in. Rows do not appear, vanish or reorder under a thumb, and new chores
wait for a refresh or the day rollover. It skips ticks while the page is
hidden.

A changed due date says something happened, not what. A completion, a skip
and a reschedule all roll the chore forward. So for each row whose chore
changed, the board reads `GET /chores/{id}/history` and crosses the row off
only when there is a completion stamped with the due date on screen. Donetick
stamps every history entry with the due date the chore had when it was
written, so a match is that occurrence and no other. The row then reads
`Done · <name>` when the person is on the roster, and plain struck when not.

Anything else that changed is not a completion. A chore still active takes
on Donetick's copy and reads as moved, still to do, so a tap completes the
occurrence now showing. A chore gone with no completion (archived, deleted)
is left as drawn, and the completion's own check covers it.

**It only touches settled rows.** `idle`, `moved` and `error` rows can be
caught up. A row being picked, rescheduled or sent, or one this board
completed itself, is never touched. Status is checked when the poll sets out
and again when its answers land, because a row can be tapped while its
history is on the way.

**A poll that overlaps a refresh is thrown away.** A refresh bumps a
generation counter when it starts and again when it lands. Otherwise a history
answer about the old row would cross off the new occurrence the refresh just
drew.

**Failures are silent, bar a lapsed session.** If a poll fails, the board is
just older, and the next poll tries again. A banner every time the tablet's
Wi-Fi blinks would be worse than that. A lapsed session is different: every
tap would fail, so it goes to the banner. One chore's history failing costs
only that row. Donetick answers a deleted chore's history with a 500, and that
must not hold up the rest.

Why polling and not Donetick's realtime feed: as of v0.1.79 that feed is SSE
only (the WebSocket is gone). It authenticates with a JWT, cookie or
single-use ticket, never the `secretkey` API key nginx injects, and it is
gated on a plus subscription. Using it would mean storing a password and
logging in from a sidecar, all against an API that already changed once.

## How it fits together

```
browser ──https──> traefik ──> ticker (nginx, one container)
                    │            ├─ /        → /usr/share/nginx/html   (Vite build)
                    │            └─ /api/*   → ${DONETICK_URL}/api/*
                    │                          + secretkey: ${DONETICK_API_KEY}
                    └─ middlewares: traefik-internal, traefik-forward-auth
```

The single most important design point: **the Donetick API key never reaches
the browser.** nginx injects it as a `secretkey` request header at proxy time.
Because `/api/*` is served from the app's own origin, there is also no CORS
involved and `roles/donetick` needs no changes at all.

The container talks to Donetick over the shared `traefik_traefik` overlay
network by its Swarm service DNS name (`donetick_donetick:2021`), not back out
through Traefik. That skips TLS termination and the `traefik-internal` IP
allowlist for internal traffic.

Auth is `traefik-forward-auth` (Google OIDC) plus `traefik-internal` (VPN/LAN
IP allowlist). There is still no per-user login: one shared API key, and the
board *asks* who finished a chore rather than knowing. Which is why that key's
user has to be an admin or manager of the circle — that is the permission
`completedBy` is checked against.

## File map

Abridged — the parts worth knowing before you go looking.

```
roles/ticker/
  Dockerfile                     multi-stage: node build → nginx
  nginx/default.conf.template    envsubst'd at container start
  tasks/main.yml                 DNS → build/push → docker_stack, two services
  public/                        manifest + icons, copied to dist/ by Vite
  src/
    api/donetick.ts              fetch wrappers + error classification
    lib/chores.ts                helpers for chores
    lib/description.ts           allowlist sanitizer for Donetick's Quill HTML
    lib/users.ts                 the roster, parsed from VITE_TICKER_USERS
    lib/config.ts                the runtime flag, read from /config.js
    lib/errors.ts                SessionExpiredError / NetworkError /
                                 ChoreChangedError / ApiError
    lib/queue.ts                 serialises completions, one request at a time
    hooks/useChores.ts           chores, per-row state, loading, errors
    hooks/usePublicOnly.ts       the Public toggle, persisted to localStorage
    hooks/useDayRollover.ts      reloads the page when the local date changes
    hooks/usePolling.ts          five-minute tick for catching up, visible only
    components/                  ChoreList, ChoreRow, RefreshButton,
                                 PublicFilterButton, ErrorBanner
    App.tsx                      composition only
    styles.css                   plain CSS, custom properties, no framework
```

All filtering, sorting, and date formatting are pure functions that take `now`
as an explicit parameter. No test depends on the wall clock. Keep it that way.

## Local development

`.envrc` (direnv + fnm) pins Node 24 and puts `node_modules/.bin` on PATH.

```bash
yarn install
yarn test          # vitest
yarn test:watch
yarn build         # tsc -b && vite build
yarn dev           # http://localhost:7926
```

The dev server has no Donetick behind it, so the app will show the
"Can't reach the server" banner — which is itself worth seeing. To develop
against real data, add a temporary proxy to `vite.config.ts`:

```ts
server: {
    port: 7926,
    proxy: {
        '/api': {
            target: 'https://donetick.<domain>',
            changeOrigin: true,
            headers: { secretkey: process.env.DONETICK_API_KEY ?? '' },
        },
    },
},
```

The picker is absent in dev unless the roster is set, because it comes from the
build environment rather than from Donetick:

```bash
VITE_TICKER_USERS='[{"name":"Jane","id":1},{"name":"John","id":2}]' yarn dev
```

Pass the key by environment variable and never commit it. Both
`http://localhost:5173` and `http://localhost:7926` are already in Donetick's
`cors_allow_origins` (see `roles/donetick/tasks/main.yml`), though this proxy
path is server-side and does not need them.

## Traps

**Donetick's routes do not always match its swagger, and `fetch` hides the
difference.** The list route is `/api/v1/chores/` *with* a trailing slash;
without it Donetick answers `301` and a plain `fetch` follows the redirect
silently, so nothing looks wrong from the browser console — but the redirect
loses the auth context and the app reports a bogus "session expired". `POST
/chores/{id}/do` does not redirect. Check any new endpoint against the running
server, not the swagger page, and pin the exact path with a test.

**And the slash rule is per-route, not a convention.** `GET
/api/v1/chores/{id}` is the exact *inverse* of the list above: it takes no
trailing slash, and `/chores/{id}/` answers a `301` back to it — the same
bogus "session expired" from the opposite mistake. There is nothing to
memorise and nothing to generalise; each route is what the running server says
it is. That route also answers a missing id with **500**, not 404, so a chore
deleted out from under the board surfaces as an ordinary `ApiError` carrying
Donetick's `Failed to retrieve chore`. That is deliberate: a 500 is also what a
genuinely broken server returns, and reading it as "this chore is gone" would
collapse two failure classes that need to stay apart.

**`completedBy` takes Donetick's `userId`, not the membership `id`.**
`/api/v1/circles/members` returns both on every row: an `id` identifying the
membership and a `userId` identifying the person. They are equal for the first
member of a circle and diverge for everyone added later — so reading the wrong
field credits the founder correctly and silently miscredits everybody else,
which is the kind of bug that gets noticed months later in the history. The
roster in `VITE_TICKER_USERS` holds `userId`, and `users.test.ts` says so.

**`completionWindow` is in hours, and Donetick's own source says otherwise.**
The field is commented "Number seconds before the chore is due that it can be
completed" in `internal/chore/model/model.go`, but the handler that enforces it
computes `NextDueDate.Add(-time.Hour * time.Duration(*CompletionWindow))`. The
handler is what actually rejects a completion, so hours it is. Reading the
comment instead would make the filter about 3600× too narrow to ever fire.

**Every request uses `redirect: 'manual'`.** This is not a style choice.
`traefik-forward-auth` answers an expired session with `307 →
accounts.google.com` for every request, with no XHR-aware branch returning a
clean 401. Under the default `redirect: 'follow'` the browser chases that
cross-origin, Google sends no CORS headers, and `fetch` rejects with a bare
`TypeError` indistinguishable from the server being down — and retrying never
helps. `redirect: 'manual'` turns it into an `opaqueredirect` response we can
identify. Recovery requires `window.location.reload()`, because the OIDC
round-trip needs a top-level navigation.

That gives three failure classes, and they must stay separate — collapsing any
two of them produces an error message that sends you to fix the wrong thing:

| Signal | Meaning | UI |
|---|---|---|
| `response.type === 'opaqueredirect'` | forward-auth session expired | "Session expired" + Reload |
| `fetch` throws `TypeError` | Donetick unreachable / VPN down | "Can't reach server" + Retry |
| non-OK status with JSON body | Donetick API error | Donetick's own message, inline on the row |

**Completions go out one at a time.** Tapping four rows in four seconds is
ordinary use of the board, and Donetick is the only thing that knows whether
each chore is still completable, so the taps queue in `lib/queue.ts` and reach
the wire in the order they were made rather than racing each other. A tap
waiting its turn is indistinguishable from one in flight — the row is already
`pending` either way, which is why the queue needed no new row state. A failed
completion does not stop the ones behind it; the queue survives a rejection and
each tap reports its own outcome. Reads are deliberately not queued, because a
refresh has no reason to sit behind a slow completion.

**That queue is why every request has a deadline.** `REQUEST_TIMEOUT_MS` is 60s,
applied with an `AbortController` rather than `AbortSignal.timeout` so the timer
can be cleared as soon as the request is done with. Without it, one connection
that never answers holds up every tap behind it for as long as the browser is
willing to wait, which is minutes. The clock starts when the request is *sent*,
not when the row is tapped, so a queued tap does not burn its timeout waiting
its turn — `donetick.test.ts` pins that. A timed-out request surfaces as
`NetworkError`: from the row's side, no answer came back. The value is generous
on purpose. It is there to bound a dead connection, not to police how long a
healthy request may take.

**A 502 from this proxy means Donetick hung up, not that it is down.** Its
SQLite lives on GlusterFS and logs `SLOW SQL` at 200ms–1.1s a query, and a
completion makes dozens of them. Donetick's own `write_timeout` is Go's
`http.Server.WriteTimeout`, which does not answer with an error — it closes the
socket mid-handler, so nginx logs `upstream prematurely closed connection while
reading response header` and returns a bare 502 for work the server then goes
on to finish. The row shows an error and the chore is completed anyway. At 10s
this fired regularly; the three deadlines are now nested Donetick 30s < nginx
45s < browser 60s, innermost first, and they must stay in that order. Raising
only the proxy converts the 502 into a 504 and fixes nothing.

**Do not retry a failed completion automatically.** The failure above happens
*after* Donetick has begun the work, so a retry can double-complete a chore.
The Done button is deliberately the only thing that re-sends one. The staleness
guard does not make retrying safe — a 502 is exactly the case where Donetick
finishes the work it never answered for, and the guard's read races that same
unanswered write.

**Never state what you have not confirmed.** An empty list mid-load is not the
same fact as "nothing is due", and neither is an empty list after a failed
load. Rendering any of them as the others is the bug this app is most prone to.
Per-row state is likewise cleared only *after* replacement data arrives, so a
completed row never un-strikes itself against a stale list. `App.test.tsx`
enforces this; extend those tests rather than working around them.

## What the UI is built on

The per-decision reasoning lives in comments in `styles.css`, next to the code
it explains. These are the rules those decisions come from — worth knowing
before changing any of it.

**Colour carries the whole signal.** Nothing on a row is labelled: not the
priority band, not the Done button. So states have to differ by *hue*, never by
brightness or opacity, and every distinction has to survive both colour
schemes. A pair that separates cleanly in light mode can collapse into one
colour in dark mode. Check both.

**State reaches the whole row, not just the button.** A 3rem glyph at the end
of a row is not readable at arm's length, so pending, done, and error each wash
the row in the same hue as their own button — the row amplifies its control
rather than adding a second signal to decode. Strength is one shared token,
`--wash`, and it is deliberately higher in dark mode (22% against 15%): the mix
that reads clearly over warm paper all but vanishes over a near-black board,
because there is so little light in the ground for it to shift. Three surfaces
carry the hue, each further up than the last: the ground at `--wash`, the bottom
rule at `--wash-rule`, the text at `--tint`. A run of rows in one state fuses
into a block rather than reading as separate stripes, and the type sits on the
ground instead of on top of it. Each state names its hue once as `--hue` and the
three surfaces are written against that, so a new state is a hue, not another
block of rules.

**A toggle that is on fills in.** `.control` is one button style for the whole
header, and the only state it adds is `[aria-pressed='true']` — the same
inversion hover already uses, made permanent. Outline reads as *available*,
solid as *in force*, and that distinction is load-bearing here: a filtered list
looks exactly like a short one, so the button is the only thing on screen
saying that chores are being held back. It fills with `--ink` rather than a
colour of its own, because every hue on this board already means a row state.

**The row never changes size, and nothing on it uses opacity.** A thumb may be
resting on it, and the list must not reflow under a finger mid-tap. In-flight is
shown by recolouring in place, not by fading — a dimmed control reads as
*unavailable*, the opposite of "working on it". Where something must recede — the
name on a completed row — it recedes by *colour*: muted ink plus the state hue,
never `opacity`. This is not stylistic. Fading text toward its own background is
the fastest way to lose contrast without noticing, and the done row is where it
bites hardest: at `opacity: 0.55` the name measured 3.2:1 against its own wash,
making the row you had just cleared the least readable one on the board.

**Check contrast against the wash, not against paper.** `--ink-soft` clears 5:1
on bare paper and fails on every washed row — the wash raises the ground under it
by about a point. That is what `--ink-muted` is for: secondary text on a washed
row, pulled halfway back to `--ink` to buy the margin back. Any new state colour
has to be measured over its own wash in *both* schemes; the floor is 4.5:1, and
everything currently on the board sits between 5.15:1 and 9.32:1. The name has
the most headroom and can afford the most hue, which is why `--tint` can be as
high as 35% without costing anything that matters.

**The description band is the one place the app renders HTML it did not
write.** Donetick stores a chore's description as rich markup from its Quill
editor — paragraphs, bullet lists, and in at least one case an eight-row table
— so showing it means `dangerouslySetInnerHTML`, the only one in the app.
Everything that makes that safe is in `lib/description.ts`: an *allowlist* of
text-bearing tags, every attribute stripped, `<script>`/`<style>` removed
outright, anything unrecognised unwrapped to its own text, and `href` allowed
only when it starts `http://` or `https://`. Never pass `chore.description` to
that prop directly, and keep the allowlist an allowlist — a denylist would let
whatever Quill emits next through unexamined. Two of its tests are the
guardrail: one proves a `<script>` in a description never reaches the page, the
other proves the band is absent rather than empty when a chore has no
description.

**The tomorrow badge is a shape, not a colour.** Everything listed is overdue
or due inside 24 hours, so "in 20 hours" is the one reading a glance cannot
resolve — whether it lands tonight or tomorrow depends on the time of day, and
11pm and 1am are four hours and one date apart. But a chore that turns out to
be tomorrow's is the *least* urgent thing on the board, so the mark has to read
as **distinct, not urgent**: a hue would claim priority it does not have, and
every hue in the palette already means a priority band or a row state anyway.
An outline is a shape nothing else on the row has, which is enough to catch a
scanning eye without shouting. It is drawn in `currentColor` inside `.row__due`
rather than beside it, so the pending/done/error rules that tint the due line
carry the outline and the letters together — no per-state rule of its own, and
no contrast to re-measure over each wash.

**A badge changes the height of the line it sits in.** `.row__due` carries an
explicit `line-height: 1.5` so a row with a badge is exactly as tall as a row
without; left to the default, a badged row is 4px taller and the due column
stops being a straight line down the list. The ratio is not free to be tuned by
eye: the due line's `font-size` is a `clamp()` while the badge's border stays
1px, so the number has to clear the *smallest* type size, not the largest —
1.45 is enough at 0.95rem and fails at 0.75rem. Change `.row__badge`'s
`line-height` or padding and this has to be rechecked at both ends.

**The picker is the one state with no colour, because it is the one state with
words.** Every hue on this board already means something — four priority bands,
amber working, green done, red failed — so a fifth would have to be read
against all of them, and the buttons are in plain letters regardless. 
They are drawn as `--ink` outlines, the same "available" mark `.control`
uses in the header.

**Opening the picker must not resize the row.** The height of an ordinary row
comes from its name and due line, which together stand taller than the 3rem
Done button beside them — so a picker that *replaced* the text made the row 8px
shorter and hopped every row below it upward, exactly while a thumb was on its
way to the second tap. The text therefore stays in the grid and only stops
being visible: `aria-hidden` on `.row__text` plus `visibility: hidden`, with
the picker laid over the same grid line. `display: none` or unmounting it
brings the bug straight back.

**Meaning that is only visual is missing meaning.** An icon-only button needs
the chore name in `aria-label` — a screen reader hitting four identical "Done"
buttons has nothing to go on — and a state shown by swapping a glyph needs
`aria-busy` alongside it.

**The mark has to survive being tiny.** The app icon is flat — one tick, one
ground, no gradient and no shadow. Earlier drafts drew a split-flap tile
mid-turn, and every one of them lost the tick below about 40px, which is the
only size that decides whether the icon is any use. Same rule as the rest of
the board: it is read at a glance or it is not read.

## Installing it as an app

`public/manifest.json` makes the board installable to a home screen, so a phone
or a wall tablet opens it without browser chrome in the way.

**No service worker.** Offline support is out of scope, and installability has
not needed one for years — manifest, icons, HTTPS. This adds no JavaScript and
no runtime dependency; keep it that way.

**The icon ships twice.** Android may mask an adaptive icon to any shape inside
a circle of 80% of the canvas, and at full size the tick reaches 203px from
centre against a 204.8px safe radius — legal by under two pixels, which is not
a margin. `icon-maskable.svg` is the same mark at 0.82. Ship only the uncropped
one and Android pillarboxes it onto a white square.

**Safari reads almost none of the manifest.** It ignores the manifest's icons
for the home screen, and older versions ignore `display: standalone`, so the
`apple-*` tags in `index.html` duplicate it on purpose. The status bar is
`black-translucent`, which runs the page under the clock — survivable only
because `viewport-fit=cover` and `.header`'s `env(safe-area-inset-top)` were
already there, inert in a browser tab and load-bearing once installed.

**A session expiry drops you into the browser.** `scope` is `/`, so
forward-auth's `307 → accounts.google.com` leads out of scope and the OS hands
the OIDC round-trip to the real browser, where you then stay. Reopening the
installed app works. `display: minimal-ui` is the fallback if that stops being
rare enough to live with.

The PNGs are committed rather than built, so the image needs no rasteriser.
Regenerate them after any change to the mark, then let `src/manifest.test.ts`
confirm each one is present at the size the manifest claims:

```bash
cd public
rsvg-convert -w 192 -h 192 icon.svg          -o icon-192.png
rsvg-convert -w 512 -h 512 icon.svg          -o icon-512.png
rsvg-convert -w 180 -h 180 icon.svg          -o apple-touch-icon.png
rsvg-convert -w 512 -h 512 icon-maskable.svg -o icon-maskable-512.png
```

## Deployment

```bash
task deploy --tags ticker
```

That sets both Cloudflare DNS records, builds and pushes one multi-arch image
to the Gitea registry, and deploys the Swarm stack by digest.

The stack is two services off that one image. `ticker` is the ordinary board,
routed at `ticker.<domain>` behind `traefik-internal,traefik-forward-auth`.
`kitchen` is the wall tablet's, routed at `kitchen-ticker.<domain>` behind
`traefik-internal` alone — the tablet has nobody to log in as, so the IP
allowlist is what keeps the board inside the house and `TICKER_LOCKED_PUBLIC`
is what keeps private chores off it. One build for both is the point: two
images, or a second role, is two things to drift apart.

The roster is a *build* argument rather than one of these, so changing it takes
a redeploy and not merely a restart — `task deploy --tags ticker` rebuilds the
image every time anyway. It is `config.ticker.users` in sops, a list of `name`
and `id` pairs, and `tasks/main.yml` hands it to the build as JSON via
`to_json`. Unset, it defaults to `[]` and the board keeps its single
unattributed Done button rather than failing the deploy.

The container takes four environment variables, set in `tasks/main.yml`:

| Variable | Value |
|---|---|
| `DONETICK_API_KEY` | from sops (`config.ticker.donetick_api_key`) |
| `DONETICK_URL` | `http://donetick_donetick:2021` — Swarm service DNS |
| `TZ` | `America/Los_Angeles`, so due times read as local |
| `TICKER_LOCKED_PUBLIC` | `true` on the `kitchen` service only; the image defaults it to `false` |

nginx's stock entrypoint runs `envsubst` over `/etc/nginx/templates/*.template`
at startup, which is what puts them into the config — no custom entrypoint, no
Docker secret. Rotating the key is a sops edit plus a redeploy; no image
rebuild, because the key is not in the bundle.

`TICKER_LOCKED_PUBLIC` is the one piece of configuration that reaches the
browser at runtime rather than being built in, and it goes the same way the API
key does. The template answers `GET /config.js` with one line —
`window.TICKER_LOCKED_PUBLIC='${TICKER_LOCKED_PUBLIC}';` — which `index.html`
loads as an ordinary script, before the deferred module that reads it. Only the
exact string `true` locks the board, so a misspelling costs the lock rather
than the board.

Two details in there are load-bearing. The value is substituted **inside
quotes** so that it is a string either way, and the Dockerfile gives it a
default: `envsubst` only substitutes variables that are actually set and leaves
the rest as literal text, which nginx then reads as a variable of its own and
refuses to start over. `public/config.js` holds the unlocked default for the
dev server alone — in the image the exact-match `location` answers first and
that file is never reached.

`update_config.order` is `stop-first` with one replica, so each deploy has a
few seconds where Traefik has no backend for the host and returns its
plain-text `404 page not found`. That is expected, not a broken deploy.

## Verifying a deployment

```bash
# Service is up
ssh pi 'sudo docker service ps ticker_ticker ticker_kitchen'

# Auth is actually attached — MUST be 307, not 200.
# A 200 means the middleware label is wrong and the app is open to the VPN.
curl -s -o /dev/null -w '%{http_code}\n' https://ticker.<domain>/

# The kitchen board, the other way round: 200, and locked.
# A 307 means it grew a login the tablet cannot answer; a 'false' here means
# the flag did not arrive and the board is showing private chores.
curl -s -o /dev/null -w '%{http_code}\n' https://kitchen-ticker.<domain>/
curl -s https://kitchen-ticker.<domain>/config.js

# The key is reaching Donetick (run on the node hosting the container)
ssh tart 'C=$(sudo docker ps --filter name=ticker_ticker -q | head -1);
          sudo docker exec "$C" curl -s -D - -o /dev/null http://127.0.0.1/api/v1/chores/'

# nginx access log — a 301 here means the trailing slash regressed
ssh pi 'sudo docker service logs ticker_ticker --tail 30'
```

The nginx container ships with `curl`, which makes in-cluster debugging much
easier than it sounds.

## Testing

Vitest + React Testing Library, `fetch` stubbed. Written test-first, and worth
keeping that way — the trailing-slash trap and every loading-state confusion
above was pinned by a failing test before the fix.

**The test script pins `TZ=America/Los_Angeles`**, matching the container's own
`TZ`. `isDueTomorrow` turns on a *local* calendar date, so without a pinned zone
its tests would pass or fail depending on the developer's machine — and the two
DST cases, which are the whole reason it steps the calendar day instead of
adding 24 hours, would be vacuous anywhere without DST. Its fixtures are built
from local parts (`new Date(y, m - 1, d, h)`) rather than UTC strings for the
same reason. This does not weaken the rule above: `now` is still injected, and
no test reads the wall clock.

These tests are guardrails rather than feature coverage, so do not "clean them
up":

- `useChores > does not fetch on its own after mounting` fails loudly if
  anyone adds a focus listener or an interval. Refresh is manual only.
- `donetick > requests the chores endpoint with a trailing slash` is the
  regression test for the 301 described above.
- `getChore > requests a single chore without a trailing slash` is the same
  regression test for the opposite route, where the opposite mistake produces
  the identical bogus "session expired".
- `completeChore > checks the chore when its turn comes, not when the tap was
  made` is what stops the staleness check being lifted out of the queue slot to
  somewhere that reads better. Hoisted, it would go stale by however long the
  tap waited its turn, which is the whole thing it is there to prevent.
- `completeChore > sends the next completion even when the one before it was
  refused` proves one stale row does not wedge the queue behind it.
- `web app manifest > ships every icon it references, at the size it claims`
  reads the PNG headers off disk. Nothing else in the suite touches static
  files, so without it an icon can go missing and every test still passes.
- `ChoreRow > keeps its text in the layout, hidden, so the row does not resize`
  is the guardrail for the reflow described above. It asserts something that
  looks like an implementation detail because in jsdom there is no layout to
  measure — the hidden text *is* the mechanism.
- `isDueTomorrow > is false for tonight even though the due date is tomorrow in
  UTC` is the whole point of the function. `2026-08-15 22:00` local is
  `2026-08-16` in UTC, so any implementation that compares UTC calendar dates
  badges a chore due tonight as tomorrow's, and passes every other case.

## Reference

- Design: `docs/superpowers/specs/2026-08-15-ticker-design.md`
- Plan: `docs/superpowers/plans/2026-08-15-ticker.md`
- Donetick swagger: `https://donetick.<domain>/swagger/index.html`
