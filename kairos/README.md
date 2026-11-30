# Kairos

Calendar, tasks and notes in one installable web app. You can use it on your phone, iPad and laptop. It has no build step and no server, and it doesn't track you. You host it on GitHub Pages. Your data lives in each browser and, if you turn on sync, in a private GitHub repository of your own.

## What it does

- **Calendar views:** month, week, 3 days, day and a scrolling list. You can drag events to move them and drag their bottom edge to change the length. On a laptop you can also drag events between days in month view.
- **Events:** all-day and multi-day events, locations and notes. Repeats can be daily, weekly (on chosen days), monthly or yearly, every N, until a date or N times, with skipped dates. When you change a repeating event, you choose **only this date**, **this and later dates** or **all dates**.
- **Every 2 weeks, at a glance:** an event that repeats every 2 (or 3, 4…) weeks shows in its colour on the weeks it happens and as a faint dashed outline on the weeks it doesn't, with the next date ("Not this week · next Tue 8 Dec"). Clicks go straight through the outline, and you can switch it off per event.
- **Join links:** an event whose notes or location hold a Zoom, Teams or other web link gets a **Join Zoom** / **Open link** button in the editor.
- **Apple Calendar:** put your schedule into the Calendar app on your iPhone, iPad and Mac, with alerts that work even when Kairos is closed. Use a live link that stays in sync, or a one-time `.ics` file. Any single event can be downloaded too. More in [Apple Calendar and alerts](#apple-calendar-and-alerts).
- **Plus** (`plus.js`): a morning briefing, closing the day, an exam countdown that plans study sessions, a GitHub-style activity heatmap and voice quick add. The ⚡ button (or keys `B` `E` `P` `H` `V`) opens them.
- **Tasks:** due date and time, priority (`!` to `!!!`), checklists and repeating tasks such as "water plants every sat". The Tasks page groups them into Overdue, Today, Tomorrow, Next 7 days, Later and Someday.
- **Notes:** headings, lists, links and checklists you can tick right on the card. You can pin a note or give it a date so it shows on the calendar.
- **Quick add in plain words:** `QM2 tutorial fri 12-14 weekly until 5 feb @C.3201`. A live preview shows what will be created. See the cheat sheet below.
- **Hide what you don't need:** the eye button (or `.`) hides places, descriptions and note text everywhere. Display options switch tasks, notes, completed tasks, weekends and week numbers on or off. *Minimal interface* hides tips, examples and the extra sidebar cards.
- **Map:** every event and task with a place, numbered in time order and joined by walking, cycling, transit or driving routes. Each step shows the travel time, a "leave by" time and a warning when a connection is tight or impossible. More in [The map](#the-map) below.
- **Search** across everything with `/` or `⌘K` / `Ctrl+K`.
- **Sync** across devices through a private GitHub repository. Every sync is a commit, so the repo history is also your backup.
- **Offline and installable:** add it to your Home Screen or Dock and it opens full screen, even without internet.
- **Import and export:** `.ics` files (TUMonline, Google, Apple, Outlook) plus JSON backups.
- **TUM WiSe 2026/27 starter:** one click adds the Quantum Hardware, Quantum Many-Body Physics and Quantum Mechanics 2 lectures, the Many-Body Physics tutorials (with the Zoom link) and the tutorial groups you choose. Rooms and the Christmas break are included, and the QM2 tutorial runs every 2 weeks.
- Light and dark themes, six accent colours, compact density, 12- or 24-hour clock, and Monday or Sunday week start.

---

## 1. Put it on GitHub Pages (about 5 minutes)

1. On GitHub, create a new repository, for example `kairos`. It can be **public**, because it only holds the app, not your data. GitHub Pages on a private repository needs a paid plan.
2. Upload everything in this folder so that `index.html` sits at the top level of the repository. You have two options:
   - **In the browser:** in the new repo, choose *Add file → Upload files*, drag in all files and folders, then commit.
   - **With git:**
     ```bash
     cd kairos
     git init && git add . && git commit -m "Kairos"
     git branch -M main
     git remote add origin https://github.com/<your-user>/kairos.git
     git push -u origin main
     ```
3. In the repository, go to **Settings → Pages**. Under *Build and deployment*, choose **Deploy from a branch**, then branch **main** and folder **/ (root)**, and click **Save**.
4. After a minute or two, the app is live at `https://<your-user>.github.io/kairos/`.

The empty `.nojekyll` file tells GitHub Pages to serve the files as they are. If your upload skipped it because it is hidden, the app still works.

**Bring your data along.** Each web address has its own storage, so what you entered on `localhost` doesn't appear on `github.io` by itself. Either turn on sync (step 3) on both, or on the old one use **Settings → Backup (.json)** and on the new one **Restore backup**.

**Map style on the website.** If your CARTO key is limited to `localhost`, make a second key for `<your-user>.github.io` at [carto.com/basemaps/apikey](https://carto.com/basemaps/apikey/) and paste it into `CARTO_KEY_SITE` at the top of `js/map.js`. Without it the map falls back to OpenStreetMap tiles and says so in Map settings.

**Updating later:** upload the changed files the same way (GitHub replaces files with the same name), with `VERSION` in `sw.js` raised. Every device then shows "A new version is ready".

## 2. Install it on each device

| Device | How |
|---|---|
| iPhone / iPad | Open the link in **Safari**, then tap **Share → Add to Home Screen** |
| Android | Open the link in **Chrome**, then tap **⋮ → Install app** (or *Add to Home screen*) |
| Laptop | In **Chrome or Edge**, click the install icon in the address bar. In **Safari on a Mac**, use *File → Add to Dock* |

## 3. Turn on sync across devices (recommended)

1. **Create a private repository** for your data, for example `kairos-data`. Tick *Add a README file* so it is not empty.
2. **Create a fine-grained token:** go to GitHub → **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**.
   - *Repository access:* **Only select repositories** → `kairos-data`
   - *Permissions → Repository permissions:* **Contents → Read and write**
   - Pick an expiration and copy the token (`github_pat_…`).
3. **In Kairos**, go to **Settings → Sync across devices**. Enter your GitHub user name, `kairos-data` and the token, then click **Connect and sync**.
4. **On your other devices**, do one of these:
   - fill in the same form, or
   - on the first device, click **Copy setup code**. Send it to yourself, then paste it on the other device under *Have a setup code?*. The code contains the token, so treat it like a password.

**How sync works.** Each device keeps a full copy. A sync runs:

- when the app opens,
- when you come back to it,
- every 2 minutes while it's open,
- a few seconds after you change something.

Each sync reads `kairos-data.json` from your repo and merges it with the device's copy, then writes the file back if anything changed. Within each event, task or note, the newest change wins, and deletions sync too. To roll back, open the file's history on GitHub.

**Privacy.**

- The token is stored only in the local storage of each browser where you enter it.
- The token is sent only to `api.github.com`.
- Keep the data repository private.
- You can revoke the token on GitHub at any time, which stops sync immediately.

---

## Apple Calendar and alerts

A web page can't wake itself up on a locked phone, so Kairos's own alerts only fire while it is open. Real push notifications would need a server sending them. The Calendar app on your iPhone, iPad and Mac doesn't have that limit, so Kairos can hand your schedule to it. Go to **Settings → Apple Calendar**:

- **Calendars** to include, the **alert** time (exams also get one the day before), and whether **timed tasks** such as study sessions come along.
- **Live link (stays in sync).** Needs sync (step 3) and one more permission on your token: GitHub → Settings → Developer settings → Fine-grained tokens → your token → *Account permissions* → **Gists: Read and write**. Then tap **Get my calendar link** and **Subscribe in Calendar**. On another device, **Get my calendar link** finds the same link. Kairos keeps a *secret gist* in your GitHub account up to date, and Calendar checks it for changes by itself (about hourly). Anyone who has the link can read it, so keep it to yourself. On a Mac you can choose iCloud as the location so it appears on all your Apple devices. Google Calendar: *Other calendars → From URL* with the copied link.
- **One-time file.** **Download .ics**, then on a Mac open it and pick a calendar. On an iPhone do it in Safari, open the downloads list, tap the file and **Add All**. Adding a newer file doesn't update events that are already there, so put it in a calendar of its own and delete that calendar before adding a newer file.
- **One event:** the **Calendar app** button at the bottom of the editor downloads just that event (with all its repeats).

Times go out with your time zone (for example `Europe/Berlin`), so they stay right if your phone travels.

## Quick add cheat sheet

| You type | You get |
|---|---|
| `Lunch with Ana tomorrow 12:30 @Mensa` | Event tomorrow 12:30–13:30 at Mensa |
| `QM2 tutorial fri 12-14 weekly until 5 feb @C.3201` | Every Friday 12:00–14:00 until 5 Feb |
| `Gym every mon wed 7:30-9 #personal` | Mondays and Wednesdays, in the calendar “Personal” |
| `Standup every weekday 9:15 for 15m` | Monday to Friday, 15 minutes |
| `todo submit sheet fri !!` | Task due Friday, priority !! |
| `todo water plants every sat` | Repeating task |
| `note: idea for thesis` | Note |
| `Exam 3.2.2027 9:00-11:00` | Dates with dots are day.month(.year) |
| `Party sat 22-1` | Runs past midnight |
| `Trip to Berlin 3 nov all day` | All-day event |
| `Dentist next tue at 3pm // bring card` | Text after `//` becomes the description |

- `@` starts the place. Write it last, or before date words.
- `#name` picks a calendar.
- `!`, `!!` and `!!!` set priority.
- `at 5` means 17:00. Hours from 1 to 6 are read as afternoon, so write `05:00` for early morning.
- A line with a time becomes an **event**, and a line without one becomes a **task**. You can switch the type in the preview before adding.
- On the Tasks page everything becomes a task, and on the Notes page a note.

## The map

Open **Map** in the sidebar or tab bar (key `4`).

**What it shows**

- Everything on the chosen day that has a place, numbered **1, 2, 3…** in time order. The pins use the calendar colours, tasks get square pins, and things happening at the same spot share one pin.
- **Routes** between consecutive stops, with the travel time on the map and in the list. Dotted lines are estimates.
- For each step:
  - **Leave by** time and spare minutes.
  - **Tight** when there are less than 5 minutes to spare.
  - **Late** when the gap is shorter than the trip.
  - **Overlap** when two things clash.
  - **Same building** when no travel is needed.
- **Now** card (today only): what's on now, what's next, and when to leave. Tap *Use my location* to time it from where you are.
- **Week** mode shows the whole week on one map, labelled Mo–Su.
- **Tasks with a place but no date** (errands like `todo buy paper @Rewe Garching`) appear as small check pins. The list tells you which stop of the day they are closest to.
- **Play the day** (▶) animates your route stop by stop.

**How places are found**

- TUM rooms are recognised from their code, for example `(5101.EG.501)`, using NavigaTUM. The rooms in the starter pack work offline.
- Everything else is looked up with OpenStreetMap: addresses, shops, cafés.
- You can also paste coordinates like `48.2672, 11.6759` or a Google Maps link.
- Online places are left off the map: links, *Zoom*, *Teams*, *Online*.
- If a place isn't found, it is listed under **Not on the map yet**. Tap **Pin**, then tap the map.
- If a pin is in the wrong spot, drag it. Pins and lookups are saved and sync to your other devices, so each place is only looked up once.

**Travel modes**

- **Walk, Bike, Car:** real routes from the OpenStreetMap routing service.
- **Transit:** always an estimate. Tap **Directions** in a pin's popup to open Google Maps (or Apple Maps on Apple devices) for exact connections.

**Home**

- Set your home address under **Map settings** (type it and tap *Find*, or tap *Pin*).
- Then tick **Start and end each day at home**. The plan then starts with when to leave home and ends with when you'll be back.

**Privacy for the map**

- Place lookups send only the location text to `nav.tum.de` (for TUM rooms) and `nominatim.openstreetmap.org`.
- Routes send only coordinates to `routing.openstreetmap.de`.
- Map tiles come from CARTO and OpenStreetMap.
- *Use my location* asks the browser each time you tap it. Your position is never stored or sent anywhere except as the start of a route.
- Your home address is saved with your places, so it also goes to your sync repository. That is one more reason to keep that repository private.

## Keyboard shortcuts (laptop)

| Key | Action |
|---|---|
| `N` | Add anything |
| `/` or `⌘K` / `Ctrl+K` | Search |
| `T` | Today |
| `←` `→` | Previous / next |
| `M` `W` `X` `D` `A` | Month, week, 3 days, day, list |
| `.` | Show or hide details |
| `1` `2` `3` `4` `5` | Calendar, tasks, notes, map, settings |
| `←` `→` `T` on the map | Previous / next day (or week), today |
| `⌘ Enter` / `Ctrl+Enter` | Save in the editor |

## Good to know

- **Times are “floating”.** They show exactly as typed, with no time-zone conversion, so a 10:00 lecture stays at 10:00 wherever you open the app.
  - When you import an `.ics` file, times with a named zone (`TZID`) are kept as written.
  - UTC times are converted to the calendar's own time zone if the file names one, otherwise to the device's.
- **Reminders** ("Alert before events" in Settings) only fire while the app is open. A web app cannot wake itself up without a push server. For alerts on a locked phone, use [Apple Calendar](#apple-calendar-and-alerts).
- **Every-2-weeks events** count from their first date: the QM2 tutorial starting 13 Oct falls on 24 Nov, 8 Dec, 22 Dec and so on. To shift the rhythm by a week, move the first date by a week ("all dates").
- **iPhone and iPad:** Safari may clear data for websites you haven't opened in 7 days. Apps added to the Home Screen are exempt. With sync on, everything comes back from GitHub anyway.
- **Display settings are per device.** Theme, hidden calendars and hidden details are not synced, so your phone can be minimal while your laptop shows everything.
- **Updating the app:** change the files, then bump `VERSION` at the top of `sw.js` (for example `kairos-1.3.1`) and push. Open copies will show “A new version is ready.”
- **Renaming:** change `<title>` in `index.html`, the names in `manifest.webmanifest` and the brand text in `js/main.js`.

## Files

```
index.html               app shell
manifest.webmanifest     install info (name, icons, shortcuts)
sw.js                    offline cache
css/app.css              all styles (light and dark)
css/map.css              map page styles
js/main.js               navigation, top bar, sidebar, gestures, drag and drop, reminders
js/calendar.js           month, week/3-day/day and list views
js/lists.js              Tasks and Notes pages
js/editor.js             event/task/note editor and quick-add sheet
js/settings.js           Settings page, import/export
js/quickadd.js           plain-language parser
js/recur.js, series.js   repeats and "this / later / all" edits
js/store.js, merge.js    local storage and merging
js/sync.js               GitHub sync
js/ics.js                .ics import/export, calendar-app feed (time zone, alerts)
js/applecal.js           Apple Calendar: download, single event, live link (secret gist)
js/markdown.js           safe formatting for notes
js/starter.js            TUM WiSe 2026/27 starter pack
js/map.js                Map page: stops, routes, pins, play the day
js/geo.js                place lookups (NavigaTUM, OpenStreetMap), routes, travel estimates
js/places.js             saved places (synced), pins, home
plus.js                  briefing, close the day, exams and study plan, activity heatmap, voice
vendor/leaflet/          Leaflet 1.9.4 map library (BSD-2-Clause)
tests/unit.mjs           tests for the logic
tests/map.mjs            tests for places, routes and the day plan
tests/v13.mjs            tests for off weeks, the calendar feed and the TUM schedule update
fonts/, icons/           Bricolage Grotesque (OFL) and app icons
```

## Development

There is no build step. Serve the folder and open it:

```bash
python3 -m http.server 8000     # then open http://localhost:8000
node tests/unit.mjs             # 107 checks: parser, repeats, .ics, merging, sync
node tests/map.mjs              # 78 checks: places, routes, travel times, day plan
node tests/v13.mjs              # 47 checks: off weeks, calendar feed, TUM schedule update
```

## License

The code is MIT (see `LICENSE`). The Bricolage Grotesque font is under the SIL Open Font License (`fonts/OFL.txt`). Leaflet is under the BSD 2-Clause license (`vendor/leaflet/LICENSE`). Map data © OpenStreetMap contributors, map tiles © CARTO.
