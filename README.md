# Bunkr

Attendance and bunk planning for one student, on one page.

![GitHub repo size](https://img.shields.io/github/repo-size/granth1406/Bunkr)
![GitHub last commit](https://img.shields.io/github/last-commit/granth1406/Bunkr)
![Website](https://img.shields.io/website?down_color=red\&down_message=offline\&up_color=green\&up_message=online\&url=https%3A%2F%2Fscm-project-delta.vercel.app)

Live: [scm-project-delta.vercel.app](https://scm-project-delta.vercel.app/)

---

## What it does

Bunkr keeps the numbers you would otherwise work out on your fingers: how much of
each subject you have attended, how many classes you can still miss at 75 percent,
and what a semester of skipping would cost you.

Everything is stored in `localStorage`. No account, no server, nothing leaves the
browser.

- Log a subject with the classes held and the classes attended.
- Bunk calculator: classes left, required percentage, how many you can skip.
- Warnings for anything under 75 percent.
- Weekly timetable drawn on a canvas grid.
- Attendance by subject, as a bar chart.
- CSV export and a summary.
- The same page runs as an Android app, where it keeps itself in step with the
  college portal's attendance grid on its own. See [CHALKPAD.md](./CHALKPAD.md).

## Design

Instrument panel, not a dashboard template. Near-black canvas, one electric
accent, hairlines instead of borders, layered translucency for depth, film
grain, and every figure set in tabular mono. Space Grotesk for headings, Inter
for body, JetBrains Mono for numbers and labels.

One theme only, the near-black one. Every colour is a CSS variable at the top
of `index.css`, so the accent is still a single place to change. Motion is
deliberate and short: the attendance gauge sweeps on load, figures count up,
sections rise in with a small stagger, and `prefers-reduced-motion` switches
all of it off.

## Running it

No build step and no dependencies to install. Everything else loads from a CDN.

```bash
git clone https://github.com/granth1406/Bunkr.git
cd Bunkr
```

Open `index.html` in a browser, or serve the folder with something like Live Server.

## Screenshots

![Dashboard](https://github.com/user-attachments/assets/f9099fb7-3388-43a0-8fe7-26b27da7e511)
*The dashboard: overall attendance, how many classes are still safe to miss, and the week so far.*

![Calculator](https://github.com/user-attachments/assets/d4662eb3-df7b-439a-a600-e85158b0aba2)
*The bunk calculator: what is left in the semester, and what skipping it would do to your percentage.*

## Project structure

```
Bunkr/
├── .github/             # GitHub workflows and actions
├── .vscode/             # VSCode settings
├── index.html           # Main HTML file
├── index.css            # Main CSS file
├── index.js             # Main JavaScript file
├── background3d.js      # Background particle layer
└── README.md            # Project documentation
```

## License

MIT. See [LICENSE](./LICENSE).

## Acknowledgements

Built as part of a Software Configuration Management college project.
