# Create your trading site on Mwasya

Hi! This guide takes you through every screen. Have these ready before you start:

- **Your name and email**
- **Your site name**, for example *Top Trades*
- **One address word**, small letters with no spaces, for example *toptrades*. Your site will be **toptrades.mwasya.site**.
- **Your logo** (optional), a square picture
- **Your Deriv email and password**

---

## Create your Mwasya account

Open the invite link I sent you (`mwasya.site/?invite=XXXX`). Use the link and don't just type mwasya.site, so your account is linked to me.

You'll see a card that says **WELCOME**, with **Sign up** underneath.

- In the first box, write **your full name**.
- In the second box, write **your email**.
- Click **Create account**.

Deriv's login page opens. Log in with your Deriv email and password, then click **Allow**. You're brought back to Mwasya, to a page called **Overview**.

> **How Mwasya looks:** there's a menu on the left (on a phone, tap **☰** at the top to open it). The items you'll use are **Overview**, **Sites**, **Billing** and **Support**.

---

## Start your site

In the left menu, click **Sites**. The page title says **My websites**.

- If you have no sites yet, click **Start building**.
- Otherwise, click **+ New site** at the top right.

> **How the builder works:**
> - You go through **11 cards**, one at a time.
> - At the very top is a row of **11 small lights**, one per card. 🟢 Green means that card is done. 🔴 Red means something is missing. Hover over or tap a light to see what's missing, and tap it to jump to that card.
> - Each card has a small label at the top, like **Name · 1 of 11**, so you know where you are.
> - Click the **›** arrow on the right side to go forward and **‹** to go back. On a phone you can swipe left and right.
> - Your work saves each time you move to another card.
> - **Exit** at the top left takes you out, and you can come back later.

---

## What should we call your site?

There's one big box.

- Write **your site name**, for example *Top Trades*.
- Click **Create my site ›**.

---

## Pick your free address

You'll see `https://` [ box ] `.mwasya.site`.

- In the box, write **your address word**, for example *toptrades*.
- Click **›**.

> Already own a domain? There's a link under the box: *"Already own a domain (Namecheap, GoDaddy, Truehost…)? Connect it."* You can use it now, or do this later on the **"Your address"** card.

---

## What should visitors be able to do?

This card is a list of options. Click one to turn it on, and a ✓ appears on the right. Click it again to turn it off.

- **Run bots**
- **Free bot files**
- **Trade by hand**
- **Live prices**
- **Analysis tools**
- **Daily plan**
- **Learn**
- **Deposit button**

Turn on at least one; I recommend all of them. Login and the dashboard are always on. Click **›**.

---

## Add a logo

- Click the logo box and choose your logo picture (PNG, JPG or WebP). If you skip it, your initials are used.
- In **Tagline (optional)**, you can write a short line, for example *Bots that trade while you sleep*.
- Underneath is a **preview** of your site, which updates as you make changes.
- Click **›**.

---

## Designs for *Top Trades*

(The heading shows **your** site name.)

This card has three parts:

- **Designs:** small preview tiles. Click one, and the first is marked **Best match**.
- **Layout:** how the menu sits on a computer. Click one.
- **On phones:** choose **Menu** (a ☰ button) or **Tabs** (a row of tabs across the top).

Click **›**.

---

## Choose your colours

- Click one of the **colour circles**, or click **Custom** to pick your exact brand colour.
- Click **Dark** or **Light** for the background style.
- Under **More colours** (optional), you can set the background, tab bar and Deposit button colours separately. Each one shows **Design default** until you change it, and **↺** resets it.
- Check the preview and click **›**.

---

## Which free bots should appear?

This card lists your bot files. Tick the ones your clients get for free. If you tick none, they get all your published files. Click **›**.

---

## Connect your Deriv app ⚠️ the important one

Under the heading it says: *"Your clients log in through your Deriv app, so Deriv pays the markup straight to you."*

You'll see **4 coloured cards** that slide by on their own. They stop moving once you start typing.

- 🔵 **Register your app**
- 🟣 **Add these redirect URIs**: shows your address, for example `https://toptrades.mwasya.site/callback`
- 🟠 **Set your markup**: a slider
- 🟢 **Paste your App ID**: an empty box

Keep this card open and do the following:

**Copy your redirect URI from Mwasya.**
On the purple card **Add these redirect URIs**, select the address that ends in **/callback** and copy it (Ctrl+C, or long-press and choose Copy on a phone).

**Create your Deriv app.** Open a **new tab** and go to **developers.deriv.com**.
- Click **Log in** and use your Deriv email and password.
- Open **Manage applications** (or **Registered apps**).
- Click **Register a new application**.
- **App name:** write **your site name**, the same as on Mwasya. Clients see this when they log in.
- **Logo:** upload your logo if it asks.
- **Website URL:** write your site's address **without** /callback, for example `https://toptrades.mwasya.site`. That's the purple-card address with `/callback` removed.
- **Scopes:** tick **trade** only.
- **Redirect URI:** **paste** what you copied from Mwasya. Don't type it by hand and don't add anything to it.
- Click **Register** / **Save**.

| Deriv box | What to paste | Example |
|---|---|---|
| **Website URL** | Your site's address | `https://toptrades.mwasya.site` |
| **Redirect URI** | The same address with `/callback` on the end | `https://toptrades.mwasya.site/callback` |

**Copy your App ID from Deriv.**
Deriv now shows your **App ID**. Copy it.

**Go back to the Mwasya tab.**
- On the orange card **Set your markup**, drag the slider (0% to 3%). This is what you earn on each trade your clients make.
- On the green card **Paste your App ID**, click the box and **paste** the App ID.
- Click **›**. The **Deriv app** light at the top should turn 🟢.

---

## Your address

Under the heading it says: *"Live now on toptrades.mwasya.site. Buy a domain or connect one you own."*

**Not using your own domain?** Just click **›**.

**Using your own domain?** The **Your own domain** box has two tabs:

**I already own one**
- Click **I already own one**.
- Write your domain in the box, for example *toptrades.com*, and click **Connect**.
- A table appears with the columns **Type**, **Name / Host** and **Value / Points to**.
- Log in to your domain company (Namecheap, GoDaddy, Truehost…) and open **DNS settings**. For each row in the table, click **Add record** and copy in the Type, Host and Value exactly. Save.
- Back on Mwasya, a blue line says *"Add https://toptrades.com/callback to your Deriv app."* Copy that address, then go to **developers.deriv.com**, open your app, and **add** it as a second Redirect URI. Keep the first one. Save.
- Click **Check again**. While the security certificate is being set up, it says *"DNS is set. Your secure certificate is being issued…"*. Wait a few minutes and click **Check again** again.
- When it says *"Your trading site is live at https://toptrades.com"*, it's ready. Don't share the domain before you see that.

**Buy a new domain**
- Click **Buy a new domain**, search for a name, and click **Buy**.
- Fill in your details. Then add the new **…/callback** address on Deriv, the same as above.

Click **›**.

---

## Your socials

It says: *"Clients open these from your site's menu. Leave any blank."*

Paste your Telegram, WhatsApp, YouTube and other links, then click **›**.

---

## Ready to deploy

This is the last card.

- At the top is a **preview** of your site.
- Below it is a list with **Address**, **Design**, **Tabs**, **Free bots** and **Deriv app**. If **Deriv app** says **Missing** in red, go back to **"Connect your Deriv app"**.
- **Preview as a client ↗** opens your site exactly as your clients will see it.
- There may be a **checklist** that shows how many steps are left before clients can trade:
  - If a row says *"Add https://…/callback to your Deriv app"*, click **Copy URI**, then paste it on **developers.deriv.com**, under your app's **Redirect URIs**, and save.
  - Other rows have a button that takes you to the card to fix.

When it's all done, click **Deploy site**.

The heading changes to **"Top Trades is live"**. Click **Open toptrades.mwasya.site ↗** to open your site. 🎉

---

## Test it, then share it

- Open your site, sign in with Deriv, switch to **demo**, and run a bot for a minute.
- Back on Mwasya, go to **Sites**. Under your site there's **Your client link**, with **WhatsApp** and **Telegram** buttons to share it.

---

## If something goes wrong

- **Clients can't log in, or Deriv shows an error after login:** the Redirect URI on Deriv doesn't match. Copy it again from the purple card on **"Connect your Deriv app"** and paste it on Deriv. Don't type it by hand.
- **A light stays 🔴:** tap it and it tells you what's missing.
- **Your domain isn't live:** check the DNS records match the table exactly, then wait and click **Check again**.
- **Anything else:** click **Support** in the left menu.
