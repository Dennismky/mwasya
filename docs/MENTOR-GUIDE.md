# Create your trading site on Mwasya

## Have these ready

- Your name and email
- Your site name, for example *Top Trades*
- One address word, in small letters with no spaces, for example *toptrades*
- Your logo, a square picture (optional)
- Your Deriv email and password

---

## Before the cards

### Step 1 · Create your Mwasya account

- Open the invite link you were sent: `mwasya.site/?invite=XXXX`.
- Type your full name.
- Type your email.
- Click **Create account**.
- Log in to Deriv.
- Click **Allow**.
- You are now on **Overview**.

### Step 2 · Start a site

- In the left menu, click **Sites** (on a phone, tap **☰** first).
- Click **Start building**, or click **+ New site** if you already have a site.

> **How the cards work**
> - There are 11 cards, one per screen.
> - A row of 11 lights sits at the top: 🟢 means done, 🔴 means something is missing.
> - Tap a light to see what's missing, or to jump to that card.
> - **›** goes to the next card and **‹** goes back. On a phone you can also swipe.
> - Your work saves every time you move to another card.
> - **Exit** leaves the builder. You can come back later.

---

## The 11 cards

### Card 1 · Name

- Type your site name, for example *Top Trades*.
- Click **Create my site ›**.

### Card 2 · Address

- Type your address word, for example *toptrades*.
- Your address will be **toptrades.mwasya.site**.
- Own a domain already? Click **Connect it** under the box, or do it on Card 9.
- Click **›**.

### Card 3 · Tabs

- Click each feature you want, and a ✓ shows it is on:
  - Run bots
  - Free bot files
  - Trade by hand
  - Live prices
  - Analysis tools
  - Daily plan
  - Learn
  - Deposit button
- Turn on at least one. All of them is recommended.
- Click **›**.

### Card 4 · Logo

- Click the logo box and pick your logo (PNG, JPG or WebP).
- No logo? Your initials are used instead.
- Type a tagline if you want one, for example *Bots that trade while you sleep*.
- Click **›**.

### Card 5 · Design

- Click a design tile. The first tile is the **Best match**.
- Click a **Layout**, which sets where the menu sits on a computer.
- Choose how it looks **On phones**: **Menu** (☰) or **Tabs**.
- Click **›**.

### Card 6 · Colours

- Click a colour circle, or click **Custom** for your exact brand colour.
- Click **Dark** or **Light**.
- Optionally, set the background, tab bar and Deposit button colours under **More colours**. **↺** resets each one.
- Click **›**.

### Card 7 · Free bots

- Tick the bot files your clients get for free.
- Tick none and they get all your published files.
- Click **›**.

### Card 8 · Deriv app ⚠️ the important one

On Mwasya:
- On the purple card, copy the address that ends in **/callback**.

On Deriv, in a new tab:
- Go to **developers.deriv.com**.
- Log in with your Deriv email and password.
- Open **Manage applications**.
- Click **Register a new application**.
- **App name:** type your site name.
- **Logo:** upload your logo.
- **Website URL:** type your address without /callback, for example `https://toptrades.mwasya.site`.
- **Scopes:** tick **trade** only.
- **Redirect URI:** paste the /callback address from Mwasya. Don't type it by hand.
- Click **Register**.
- Copy your **App ID**.

Back on Mwasya:
- On the orange card, drag the markup slider (0% to 3%). That is what you earn on each trade.
- On the green card, paste your **App ID**.
- Click **›**.
- Check that the **Deriv app** light is 🟢.

### Card 9 · Domain

- No domain of your own? Click **›**.

**I already own one**
- Click **I already own one**.
- Type your domain, for example *toptrades.com*.
- Click **Connect**.
- Copy each row of the table (Type, Host, Value) into your domain company's **DNS settings**.
- Save.
- On Deriv, add `https://toptrades.com/callback` as a second Redirect URI and keep the first one.
- Click **Check again**. Wait a few minutes and repeat until you see *"Your trading site is live at https://toptrades.com"*.
- Click **›**.

**Buy a new domain**
- Click **Buy a new domain**.
- Search for a name.
- Click **Buy**.
- Fill in your details.
- On Deriv, add its **/callback** address the same way as above.
- Click **›**.

### Card 10 · Socials

- Paste your Telegram, WhatsApp, YouTube and other links.
- Leave any blank that you don't use.
- Click **›**.

### Card 11 · Deploy

- Check the list. If **Deriv app** shows **Missing**, go back to Card 8.
- Click **Preview as a client ↗** to see your site the way clients will.
- Fix any checklist rows. Each row has a button that takes you to the right card.
- Click **Deploy site**.
- Click **Open toptrades.mwasya.site ↗**. 🎉

---

## After deploying

### Test it

- Open your site.
- Log in with Deriv.
- Switch to **Demo**.
- Run a bot for a minute.

### Share it

- On Mwasya, go to **Overview** and find your site under the greeting.
- Click **Copy link**, or go to **Sites** and use the **WhatsApp** or **Telegram** button.

---

## If something goes wrong

- **Clients can't log in:** the Redirect URI on Deriv is wrong. Copy it again from the purple card on Card 8 and paste it on Deriv.
- **A light stays 🔴:** tap it to see what's missing.
- **Your domain isn't live:** check the DNS rows match exactly, wait, then click **Check again**.
- **Your site has no link on Overview:** it isn't finished. The row says what's missing, and **Finish setup** takes you there.
- **Anything else:** click **Support** in the left menu.
