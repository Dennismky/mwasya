# Maridadi Nail Academy

An online nail technician course for Kenya. Students follow the steps in order, and every step ends with a
5-question quiz scored out of 5. You run everything from the admin page.

- **Student site:** `/`: home, course steps, nail art, about
- **Admin:** `/admin`: edit lessons, paste video links, write the 5 questions, arrange steps, school details, backups

No dependencies: only Node.js 18 or newer.

## Run it on your computer

```bash
cd nails
ADMIN_PASSWORD="choose-a-strong-password" node server.js
```

Open http://localhost:4000 for students and http://localhost:4000/admin to log in.
On Windows PowerShell: `$env:ADMIN_PASSWORD="choose-a-strong-password"; node server.js`

## How the admin works

- **Lessons tab:** the list on the left is the order students see. Drag a lesson, or use the ↑ ↓ buttons.
  Click a lesson to edit it:
  - **Video or link:** paste a YouTube or Vimeo link (it plays inside the lesson) or any other link
    (TikTok, Instagram, Google Drive: students get an "open" button). The box underneath shows the current link.
  - **Lesson text:** `## Heading`, `- bullet`, `1. step`, `**bold**`, `> Tip: ...`, `> Warning: ...`, `> Kenya: ...`.
    Press **Preview** to see it the way students will.
  - **Quiz:** 5 questions, up to 4 answers each. Tick the circle next to the right answer and add an explanation.
  - **Show to students:** untick it to keep a lesson as a draft.
  - **Section:** "Course steps" or "Nail Art".
- **School details:** name, tagline, business email, phone, WhatsApp, Instagram, location, About text.
- **Backup:** download the whole course as one file, load it back, or restore the starting course.

Student progress (best score per step) is saved in each student's own browser.

## Where the course is stored

`data/course.json` is created on first start from `seed.js` (the starting curriculum). After that, all changes
are made in the admin panel and saved to that file. Download a backup from the admin panel regularly.

Settings (environment variables):

| Name | What it does |
|---|---|
| `ADMIN_PASSWORD` | Admin password. Admin login is off until you set it. |
| `PORT` | Port to listen on (default 4000). |
| `DATA_DIR` | Folder for `course.json` (default `nails/data`). Point it at a persistent disk when hosting. |
| `SESSION_SECRET` | Optional. A long random string for signing admin logins. |

## Putting it online

Any host that runs Node.js and has a **persistent disk** works, for example a small VPS (Truehost, Safaricom
cloud, DigitalOcean) or Render / Railway with a volume attached. Set `ADMIN_PASSWORD`, set `DATA_DIR` to the
volume, and start with `node server.js`. Serve it over HTTPS (most hosts do this for you).

Without a persistent disk, lesson edits are lost whenever the host restarts. Vercel's serverless functions do
not keep files, so this server is not a fit there as it is.

## Preview build

`node scripts/build-preview.mjs` makes a single-page preview (no server) in `preview/`. In the preview, admin
edits are kept only in that browser.
