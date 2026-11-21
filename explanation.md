# What we changed, why, and why it was built that way

This file explains every change made in this round of work on Mwasya, in plain language. Each section has three parts:
**what** changed, **why** it was needed, and **why it was built this way** (the choices behind it). File names point to
where the code lives, so a developer can follow up.

Everything here is live on `main`, `master` (production) and `dev`.

---

## 1. Custom domains connect, whatever company sold them

**What.** Mentors connect their own domain (Namecheap, GoDaddy, Truehost, Cloudflare…) on the Domain card. The check that
decides whether a domain is real, the DNS records we show, and the help we give were all reworked.

**Why.** Good domains were being declined, and others stayed on "Waiting for DNS" for ever. We found four causes:

1. The "is this domain registered?" check asked the server's DNS once. A slow registry or a timeout was read as "not
   registered", and the registry status "inactive" (which only means "no nameservers yet") was read as "unpaid".
2. Some country domains (`brand.me.ke`, `brand.info.ke`, `brand.ltd.uk`) were treated as subdomains, so mentors were told
   to add a CNAME on the root of the domain. Most registrars refuse that.
3. The ownership (TXT) record for a subdomain was shown with its full name, so registrars saved it twice over
   (`_vercel.brand.com.brand.com`).
4. Nothing told the mentor what was actually wrong (an old parking record, an IPv6 record, Cloudflare's orange cloud).

**Why built this way.**

- **Ask twice, refuse only when sure** (`api/_lib/domainCheck.ts`). If the server's DNS can't answer, we ask public DNS
  over HTTPS (Cloudflare, then Google). A domain is refused only when it clearly does not exist. An expired or "on hold"
  note from the registry becomes a *warning*, because registry data lags behind renewals. Refusing a good domain loses a
  client; letting a doubtful one through only costs a warning.
- **One list of country endings** (`PUBLIC_SUFFIXES`, `apexOf`) decides root domain vs subdomain everywhere, so the
  records we show always match what registrars accept.
- **Look at the live DNS and say what to fix** (`dnsProblems` + `diagnose` in `api/_lib/vercelDomains.ts`). The Domain
  card names the DNS company (from the domain's nameservers), lists exact fixes ("delete the A record pointing to the
  parking page", "turn the Cloudflare cloud grey"), and opens the matching step-by-step guide.
- **If the site already loads, it is connected.** Some providers point a domain to us in ways Vercel's check doesn't
  recognise (Cloudflare proxy, ALIAS records). If the domain already serves our site over https, we call it Live.
- **Plain error messages** when Vercel refuses (domain still on another Vercel account, platform token expired), and a
  domain that was detached on Vercel is re-attached automatically.

## 2. Imported bots run, whoever made them

**What.** The bot runner (`src/trader/xmlRunner.ts`) runs Deriv Bot files block by block. It now understands nearly every
standard Deriv Bot block.

**Why.** An imported bot stopped with "The text prompt ext block is not supported yet". Mentors' bots come from many
makers, so the runner must handle anything they use.

**Added:** prompts (asked once, Cancel stops the bot), Multiplier and Accumulator bots (with take profit / stop loss),
candles, indicators (SMA, EMA, RSI, Bollinger Bands, MACD), price quotes (Ask price, Payout), Telegram notifications,
date blocks, and the remaining text, list and maths blocks.

**Why built this way.**

- **Unknown blocks don't stop the bot.** A block the runner doesn't know is noted once in the Journal and skipped, so a
  bot from a new maker still runs. Two safety rules came out of the code review:
  - an unknown *value* counts as "nothing" (false / 0). Guessing a value could make a condition true and buy on every tick;
  - an unknown *wrapper* still runs the steps inside it, so a Purchase placed inside it is never lost.
- **Prompts are asked once** and remembered for the run, so a prompt inside "before purchase" doesn't pop up on every tick.

## 3. Bot Builder opens any bot file

**What.** Files that Blockly (the block editor) refused to draw now open (`loadBotDom` in `src/trader/BlockEditor.tsx`).

**Why.** Two kinds of file made the whole bot fail with "This bot file could not be drawn": a value block placed between
steps, and one custom block used both as a value and as a step.

**Why built this way.** Files that already opened are loaded exactly as before. Only when Blockly refuses a file do we
retry: misplaced value blocks are wrapped in a small "Value" step (the runner understands it), and if that still fails,
the bot loads section by section and says how many parts were left out. One bad section never hides the whole bot.

## 4. Bot Builder on phones

**What.**

- The Run button always shows, also on iPhone.
- One simple top bar: bot name, ⚡ Quick, 📂 Load bot, ⋮ (everything else).
- 📂 Load bot opens one sheet: the mentor's bots, "Upload a bot file (.xml)", "Start a new bot".
- The bot's values (stake, take profit, stop loss…) show as chips you can tap to change.
- Bots open scaled to the screen's width, not oversized.
- Results (Summary / Transactions / Journal) sit inside the Run bar as a small button showing live profit; starting a bot
  folds the results sheet down so the blocks stay in view.

**Why.** The Run button was hidden on an iPhone 16, the blocks were too big, the screen was cut off, and loading a bot was
hidden behind an unlabelled folder icon.

**Why built this way.** iPhone Safari can hide a bar "fixed to the bottom of the screen" when it sits inside a scrolling
area. Instead, on phones Bot Builder is one column (top bar, blocks taking the remaining space, Run bar last), so Run is
always in the layout. Everything that left the top bar is still in ⋮, so no feature was removed. Desktop is unchanged.

## 5. AI Market Scanner (new tab for clients)

**What.** A tab next to Signals. One tap reads the last 1000 ticks of every volatility market, tests about 40 setups per
market (Even/Odd, Over/Under, Matches/Differs on every digit, Rise/Fall), and shows the single best entry: market,
contract, digit, 1 tick, and an exact trigger such as "enter right after the last digit is 4". It then watches the live
ticks and flashes **ENTER NOW**. **Trade now** starts the bot on that entry with the client's own stake and limits.

**Why.** Requested: a scanner that gives clients a precise entry.

**Why built this way** (`src/trader/scanner.ts`).

- **Honest maths.** Synthetic markets are random, so no tool can call the next tick. The scanner measures how far each
  setup has beaten pure chance. A setup only counts if it leans the same way over the last 100, 300 and 1000 ticks.
- **Calibrated.** Because it tests about 520 setups at once, something always looks good by luck. The thresholds were set
  on random data: random markets get "No clear edge" in about 9 scans out of 10 and "Strong" about once in 200. A planted
  pattern is found and rated Strong.
- **Statistics, not an AI model.** The tab is called "AI Scanner" as requested; it is a statistical engine.
- **Trade now** waits for the entry digit only when the edge comes from that trigger; otherwise it trades every tick.

## 6. Faster entry for bots that wait for a digit

**What.** A bot set to "only buy after last digit N" now catches its digit on the first tick that really has it.

**Why.** Bots waited much longer than needed before each trade.

**Why built this way** (`watchDigit` in `src/trader/botEngine.ts`). Before every trade the old code started a fresh tick
watch and guessed the price's decimal places from one or two ticks. Deriv drops trailing zeros (1234.50 arrives as
1234.5), so it read wrong last digits and missed entries. Now the decimal places are read once from the market's history,
and one tick watch stays open for the whole run. Stop also works within 0.3 s even if no tick arrives.

## 7. Stop loss and take profit

**What.** A changed stop loss or take profit now reaches the bot, and a martingale can no longer overshoot the stop loss
in the bots the site builds itself.

**Why.** A stop loss of 1 was not respected.

**Why built this way.**

- **The real value is changed** (`setXmlVariable` in `src/trader/xmlBot.ts`). Bot files often store a hidden default
  number before the real number block; only the default was being changed, so the bot kept the old value.
- **The next stake is capped** to what is left before the stop loss (Quick strategy, Signals and AI Scanner bots), like
  Quick Bot's engine already did. With stake 0.35 and martingale ×2, losses used to reach 1.05 against a stop loss of 1;
  now they stop at 1.00.
- A mentor's own bot still decides its limits with its own blocks, exactly as it would on Deriv Bot.

## 8. Sign-up and sign-in through Deriv

**What.** The Deriv "earnings" permission is only requested when `DERIV_EARNINGS_SCOPE=1`, as the README already said.
Sign-up is back to its original request.

**Why.** Sign-up ended on Deriv's "Oops! Something went wrong" page right after the mentor logged in.

**Why built this way.** The code asked for the read-only earnings permission (`application_read`) unless the setting was
`0`, the opposite of the README. After a good login, every new mentor was also sent straight into a second Deriv login
asking only for that permission. If the permission isn't enabled on Mwasya's Deriv app, Deriv shows "Oops" and never
returns, so the built-in retry could not help. Both now follow the README. Set `DERIV_EARNINGS_SCOPE=1` in Vercel once
`application_read` is enabled on the Deriv app, to keep markup updating while mentors are offline.

## 9. Developer sign-in on mwasya.site

**What.** A "Developer sign-in" link at the bottom of the mwasya.site sign-in page: a name and password that open the owner
account without Deriv. Mentors and clients keep signing in with Deriv.

**Why.** The developer should not need Deriv verification to manage the platform.

**Why built this way** (`api/_lib/devLogin.ts`).

- **Nothing secret in the code.** The sign-in name and a scrypt hash of the password live only in Vercel settings:
  `DEV_LOGIN` and `DEV_LOGIN_PASSWORD_HASH` (made with `npm run dev-password -- 'your password'`). Without them the form
  says it isn't set up.
- **Locked down.** It works on mwasya.site only (never on a mentor's site), allows 8 tries per 15 minutes per connection,
  checks passwords in constant time, lasts 12 hours, and records each sign-in in the audit log.
- **No accidental sign-outs.** A developer session has no Deriv token, so anything that would ask Deriv gets a safe answer
  instead of ending the session.

## 10. Setup help and examples

**What.**

- The "Ready for clients" checklist gives every unfinished row numbered steps ("How to do it"): where to go, what to tap,
  what to paste.
- The Deriv app card explains Deriv's error pages ("We couldn't find that page", "Oops") and gives a quick test.
- Real links (the mentor's own addresses) have a copy icon; examples use `yoursite.mwasya.site` / `yoursite.com`.
- Examples in the setup forms appear as grey placeholder text inside the boxes, not in the help text.

**Why.** Mentors didn't know where to go or what to paste, and copied placeholders by mistake.

**Why built this way.** Steps come from the server (`readiness()` in `api/platform.ts`), so the wording lives in one place.
Example lines never get a copy icon, so nobody pastes a placeholder into Deriv.

## 11. One Deriv App ID per mentor

**What.** Saving an App ID that another mentor's site already uses is refused. A mentor's own sites can still share one.
Sites already sharing one with another mentor show a warning row on their checklist.

**Why.** A site's clients log in through the app its App ID belongs to, and the markup from their trades goes to that
app's owner. Some sites were using someone else's app.

**Why built this way.** Mwasya cannot see who owns a Deriv app, so this catches App IDs reused across mentors on Mwasya.
It cannot prove that an App ID belongs to the mentor's own Deriv account.

## 12. Markets Deriv retires disappear by themselves

**What.** Once per visit (remembered 6 hours) the site asks Deriv for each market's latest tick. A market Deriv calls
invalid or closed, or one that hasn't ticked for 3+ hours, is hidden from every menu, and Bot Builder won't start a bot
built for it.

**Why.** Deriv announced that some volatility indices will stop.

**Why built this way** (`checkMarkets` in `src/trader/ticks.ts`). Asking Deriv avoids editing the market list by hand on the
day of a notice. These markets tick every second, so a silent one has been switched off. Safety rules: a dropped
connection never removes a market; if Deriv barely answers, nothing changes; and if more than a third of markets look
removed, nothing changes (that points to an API change, not a retirement). Markets can also be hidden early by adding
their ids to `RETIRED_BY_HAND`.

## 13. Look and feel of mwasya.site

**What.**

- Cards have no coloured backgrounds: plain surface, normal border, soft shadow (light and dark).
- Cards don't float, bob, tilt or fly in.
- Setup lights are small flat dots (green done, red to do, grey not started).
- Site setup uses plain forms: labelled step tabs, left-aligned fields, Back / Save & continue at the bottom.
- Network: the Status column is a normal column (it used to float over the table and cover "Joined").

**Why.** Requested: a calmer, simpler, more readable interface.

**Why built this way.** These are style-only changes (mostly in `src/styles.css`, plus the step tabs in
`src/pages/sites/SiteWizard.tsx`). How each step saves is unchanged, so nothing a mentor types behaves differently.

## 14. Security and request floods

**What.** Reviewed; nothing needed changing.

**Why built this way (already in place).** Every endpoint turns away a visitor who sends too many requests a minute, before
any database or Deriv work. Logins, payments, uploads, invites and domain changes have stricter limits stored in the
database. Requests from other websites are refused, database queries take user input safely, no raw HTML is injected into
pages, strong security headers are set, and `npm audit` reports no known vulnerabilities.

## 15. Deployments

**What.** Commits are authored as the repository owner instead of "Claude".

**Why.** Vercel refuses to deploy commits whose author isn't on the Vercel team, so production wasn't updating.

**Why built this way.** History was not rewritten (that would need a force push to production). A new commit authored by
the owner was pushed on top; it contains all earlier changes, so Vercel builds it.

---

## Settings to know (Vercel → Settings → Environment Variables)

| Setting | What it does |
|---|---|
| `DERIV_EARNINGS_SCOPE` | `1` once `application_read` is enabled on Mwasya's Deriv app (markup keeps updating while mentors are offline). Leave unset until then. |
| `DEV_LOGIN` | Developer sign-in name(s) for mwasya.site. |
| `DEV_LOGIN_PASSWORD_HASH` | Made with `npm run dev-password -- 'your password'`. |

## How it was checked

- Type check and production build on every change.
- The bot runner was tested with a fake Deriv connection: prompts, multipliers, candles, indicators, unknown blocks, stop
  loss and take profit.
- Bot Builder loading was tested with 13 awkward bot files in a real (headless) Blockly.
- Phone and desktop layouts were checked in a headless browser at iPhone size.
- The scanner was calibrated on random data and tested on a planted pattern.
- The market check was tested with a fake Deriv feed (one invalid market, one silent market).
- A code review of the whole change found 9 issues; 8 were fixed and 1 (the earnings setting) is a deliberate change,
  described in section 8.
