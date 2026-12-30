# Chalkpad attendance inside Bunkr (Android app)

Bunkr is still the same page. It now also runs as a phone app, and it keeps your
attendance in step with the college portal by itself.

No password is stored anywhere, and nothing goes through a server. The portal
sits behind a bot check, so the app opens the real portal in an in-app browser,
you sign in there yourself once, and a small script reads the attendance table.
From then on the app can do that on its own, in a window you never see.

## The first time

1. Open the app, go to **Log a subject**, tap **Import from Chalkpad**.
2. The portal opens inside the app. Sign in the way you normally do.
3. It finds the attendance page itself (it follows the portal's own
   *Attendance* link if it lands on a menu) and reads the grid.
4. The browser closes and Bunkr shows what it took: every subject, its
   attended/held counts, its percentage, and the semester it belongs to.

That sign-in is the only manual step. The portal's session stays in the app's
in-app browser, the way a phone browser keeps you signed in.

## After that: nothing to tap

- The app checks **when you open it** (if the last check is more than 3 hours
  old) and **every 6 hours** while it stays open.
- The check opens the portal in a **hidden** window (invisible, full size, same
  cookies as the visible one), reads the grid, closes it. You see nothing.
- The only trace is one line under the form: *Checked 2 min ago - 11 subjects -
  next in 6 h*. **Sync now** forces a check; the **Auto import** switch turns
  the whole thing off and leaves the button.
- A check that changes numbers says so for a few seconds; a check that changes
  nothing stays quiet.

## Every semester, not just this one

- The reader takes **every row on the attendance page**, all semesters the page
  lists, and keeps the semester of each row (a semester column if the grid has
  one, otherwise the semester the page itself states).
- The dashboard, the bunk maths and the alerts use **the current semester only**,
  so a subject from semester 4 can never move this semester's numbers.
- Every row of every import is also kept in `bunkrAttendanceAll`, keyed on
  subject + semester, so an old-semester subject updates itself instead of
  overwriting the current one.
- Rows are matched on subject + semester: importing again updates the numbers
  instead of adding a second copy.

## When the portal asks for a password again

The session will expire eventually. The moment the hidden window lands on a
login page, the check stops (no retrying in a loop), the app says *Chalkpad
wants a sign-in again*, and the Import button turns amber. One sign-in in the
visible window and auto import carries on. The password is never typed by Bunkr
and never stored.

Failed checks back off instead of hammering the portal: 30 minutes, then 1, 2,
4, 6 hours. After three failures in a row it stops trying on its own and asks
you to use the button.

## What it cannot do, said plainly

- **It cannot sign in for you.** There is no stored password and no server-side
  login, by design. That is why the visible Import button stays.
- **A hidden load is not a different browser.** Same WebView, same cookies, same
  user agent, no tricks: the page is asked for exactly what the visible window
  asks for. Whether the portal's bot check is happy with a background load is
  the one thing I could not test, because I never sign in as you. If it ever
  refuses, the app stops auto import and tells you, rather than trying again and
  again.
- **A page that only paints when it is visible.** If the portal builds the grid
  on scroll or animation, a hidden window may come back with nothing. Then the
  check counts as failed, and the visible Import is the way in.
- **The column layout.** I could not open the portal (bot check) and would not
  sign in as you, so the parser maps columns by header text and falls back to
  the old Chalkpad positions (attended 7th cell, delivered 10th) only when no
  header row is readable, saying so in the sheet. If a subject comes out wrong,
  the fix is one header pattern at the top of `chalkpad-inject.js`.

## Setting the app up

From the repo folder (`D:\Coding Area\Bunkr`), PowerShell:

```powershell
npm install
npm run www
npx cap add android
npx cap sync android
npx cap open android
```

`npm run www` copies the web files into `www/`, the folder that gets packed into
the app. `npx cap add android` creates `android/` once. After that `npm run sync`
is enough whenever the web files change.

In Android Studio, let Gradle finish, plug the phone in with USB debugging on,
and press Run. The first Gradle build downloads a few hundred MB; after that it
is quick. For an APK without Android Studio: `cd android` then
`gradlew.bat assembleDebug`; the APK lands in
`android\app\build\outputs\apk\debug\`.

## How it works

- `chalkpad-import.js` is the app side: the auto switch, the status line, the
  hidden and visible runs, the merge, the sheet.
- `chalkpad-inject.js` is the script that runs inside the portal page. Bunkr
  reads it as text and injects it after every page load in the in-app browser.
- The hidden run uses the plugin's own hidden mode
  (`hidden: true, invisibilityMode: 'FAKE_VISIBLE'`): invisible, full size, so
  the page lays out normally and the session cookies are the ones already there.
- The injected script finds `#masterGridTable` on cuiet.codebrigade.in. If that
  is not there it tries the older Interface table (`#attendanceResultDiv table`),
  then any table whose headers look like an attendance grid, and merges what it
  finds. Columns are matched by header text, never by fixed index.
- Rows land in the same `attendance` localStorage key Bunkr already uses, so the
  dashboard, bunk maths, alerts and the weekly chart pick them up unchanged.
  `bunkrChalkpad` holds the last-check stamp, `bunkrAttendanceAll` the full
  multi-semester set.

## Looking at it without a phone

`node scripts/make-harness.mjs` writes `harness.html`, the real app plus a fake
in-app browser (`test/harness-stub.js`, `test/harness-scenario.js`). Serve the
folder and open `harness.html?cp=log`, `?cp=sheet`, `?cp=signin`, `?cp=expired`
or `?cp=dashboard` to see each state.

The parser has offline fixtures in `test/fixtures/`, each one a page that runs
the reader and prints what it posted:

| Fixture | What it proves |
| --- | --- |
| `cuiet-attendance.html` | the current grid, semester taken from the page heading |
| `all-semesters.html` | a semester column, older semesters kept and tagged |
| `split-tables.html` | the grid split across two tables, both merged |
| `interface-attendance.html` | the older Interface layout |
| `headerless.html` | no readable headers, positional fallback |
| `login.html` | a password box: the reader reports "login required" and stops |

## Files

| File | What it is |
| --- | --- |
| `chalkpad-import.js` | app side: auto import, button, in-app browser, merge, sheet |
| `chalkpad-import.css` | styles for the auto row, the button and the sheet |
| `chalkpad-inject.js` | the script injected into the portal page |
| `package.json`, `capacitor.config.json`, `scripts/build-www.mjs` | the app shell |
| `test/fixtures/` | offline pages that exercise the parser |
| `test/harness-*.js`, `scripts/make-harness.mjs` | the fake in-app browser, for screenshots |
