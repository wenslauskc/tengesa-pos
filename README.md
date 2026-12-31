# Tengesa POS

*Tengesa* is Shona for "sell". It's a point-of-sale system for small businesses in Zimbabwe that you sell as a subscription. It works offline, and you control a kill switch that locks out shops that haven't paid.

| Selling (laptop / tablet) | Selling (phone) | Locked (unpaid / kill switch) |
|---|---|---|
| ![](docs/screenshots/sell-desktop.png) | ![](docs/screenshots/sell-phone.png) | ![](docs/screenshots/locked.png) |

## What's in it

**For the shop (the POS app)**
- **Back office for owners, simple till for staff.** The owner and managers get a Home dashboard (today's sales, profit, debts, low stock, best sellers, quick actions) and the full back office. Cashiers get just the till.
- **You choose what each role can do:** discounts, price changes, removing items, credit sales, refunds, expenses, products, stock, reports. When a cashier isn't allowed, a manager can **approve it on the spot with their PIN**, and the approval is saved on the sale.
- **Quotations:** make a quote from the till (tap **Quote**), print it on A4 or save as PDF, send it on WhatsApp, and turn it into a sale with one tap when the customer agrees. Terms are set in Settings → Quotations.
- **Your own brand:** upload your logo and motto in Settings → Business. They show in the menu, on the login screen, on quotations and on receipts.
- **Product photos (optional):** add or take a photo in the product form; it shows on the Sell tiles, works offline and syncs to every till.
- **Product codes:** type your own codes or let the app suggest them (BAK-001, DAI-002… or 1001, 1002…). Type a code on the Sell screen to add the item, or `3*BAK-001` for three. Codes are in CSV import/export.
- **Print barcode labels** (Code 128) with name and price, on A4 label sheets, a label printer or a receipt printer, then scan them with any barcode scanner.
- **Works without a mouse.** Every till action has a key: F2 charge, F3 find, F4 quantity, F6 customer, F7 discount, F8 hold, F9 held sales, F10 items/keypad, arrows and Enter to pick, + / − / * / Delete on the sale line. When paying: F3 cash, F4 EcoCash, F6 swipe, F7 on account, F8 other, F10 next currency, Enter to charge. Press **F1** on the till to see them all.
- **Prompts where they matter:** items sold by weight or length ask how much, open-price items (price 0) ask the price, and 100 or more of an item asks "are you sure?". To ask the quantity for every item, turn it on in Settings.
- **Works offline.** Data is stored on the device and the app installs from the browser, so a lost signal doesn't stop sales.
- **Multi-currency selling.** Prices are set in USD and customers can pay in USD, ZiG or Rand at the shop's own rate. One sale can mix payments, e.g. $5 cash + ZiG 100 + EcoCash.
- **Payment methods:** cash, EcoCash, swipe/card, InnBucks, OneMoney, bank transfer, on account (credit) and store credit.
- **Change as credit.** When there are no coins, the change can be saved on the customer's account instead of handing out sweets.
- **Credit book:** credit sales, debt payments, credit limits and WhatsApp payment reminders.
- **Receipts** print on 58mm/80mm thermal printers or A4, or go out on WhatsApp.
- **Barcode scanners** work: plug in a USB or Bluetooth scanner and scan.
- **Stock:** receive deliveries, write off damage/theft/expiry, do stock takes, get low-stock alerts and send an order list to a supplier on WhatsApp.
- **Price changes:** raise prices by % in one step when suppliers increase.
- **Expenses** (rent, ZESA, transport…) feed into net profit.
- **Reports:** sales, gross profit, net profit, best sellers, sales by payment method, cashier and category, plus CSV export.
- **Cash-up:** count the drawer in each currency at end of day, see whether it's over or short, print a Z-report.
- **Staff PINs** with Owner / Manager / Cashier roles.
- **Hold sales, refunds, discounts, and quick items** (selling something that isn't in the product list).
- **12 business templates** with starter products: tuckshop, grocery, hardware, pharmacy, salon, restaurant, clothing, butchery, bottle store, agro-dealer, electronics, services.
- **Tills share one shop.** Link a second (or tenth) till and they share products, prices, customers, debts, staff and sales. Each till keeps working offline; when the internet comes back they catch up. Two tills selling the same item offline both count correctly, and cash-up stays per till.
- **Backup & restore** to a file that can be shared on WhatsApp or Google Drive.
- **5 colour themes** (Midnight Blue, Ocean Teal, Emerald, Sunset, Royal Purple) that each shop picks in Settings → Look & colours.

**For you (the admin at `/admin/`)**
- A list of every shop with its status, last-seen time, devices and usage.
- **Kill switch:** suspend a shop and every one of its devices locks. Online devices lock within about a minute; offline devices lock when they next connect, or when their offline allowance runs out.
- **Expire now:** forces payment before the shop can trade again.
- **Log out a single device.**
- Record manual payments (EcoCash to your number, cash), extend subscriptions or set a date.
- **Voucher codes** to sell through agents.
- **Offline licenses** for shops with no internet, sent to them by WhatsApp or SMS.
- Plans, prices, trial length and grace days are all editable. You can also send an announcement to every shop.

**Payments:** [Paynow](https://www.paynow.co.zw) handles EcoCash, OneMoney and InnBucks (the customer gets a USSD prompt on their phone) and Visa/Mastercard/ZimSwitch (web checkout). The subscription renews automatically when payment comes through.

## How the licence and kill switch work

1. When a shop registers, it gets a **14-day free trial**.
2. Your server **signs** a license (ECDSA P-256). The app checks the signature with your public key, so the check works offline.
3. A license is valid until **whichever comes first**: the end of the paid period plus grace days, or 7 days since the device last reached your server (the "offline allowance").
4. While online, the app **checks in every minute**. That's how the kill switch reaches devices quickly.
5. If the phone's clock is moved back to dodge expiry, the app detects it and locks.
6. A locked shop **keeps its data**. It can pay, enter a voucher, or download its data, but it can't sell.

> **Being honest about limits:** this is a web app, so a skilled programmer with a shop's device in hand could modify the code on that one device. Licensing raises the cost of cheating; it can't make cheating impossible. For small shops it's a strong deterrent. The real protection is the value you give: updates, support and your server (payments, vouchers, linked devices).

## Run it locally (5 minutes)

You need [Node.js 22.5 or newer](https://nodejs.org) (it has the built-in SQLite that till sync uses). There's nothing to `npm install`.

```bash
cd server
```
```bash
cp .env.example .env
```
```bash
node server.js
```

- POS app: http://localhost:8080
- Admin: http://localhost:8080/admin/ (the password is `ADMIN_PASSWORD` from `.env`; if that's empty, the server prints a generated one)
- Without Paynow keys, payments run in **demo mode** and confirm after about 6 seconds with no real money moving.

Run the tests:

```bash
cd server && npm test
```

## Go live

### 1. Get a server and domain
A small VPS (1 GB RAM, about $5/month) works, e.g. Hetzner, DigitalOcean, Contabo, or a local host such as ZOL/Liquid. Point a domain such as `pos.yourbusiness.co.zw` at it.

**HTTPS is required.** Offline mode and the license checks only work over https. [Caddy](https://caddyserver.com) sets up HTTPS for you. Its `/etc/caddy/Caddyfile` is two lines:

```
pos.yourbusiness.co.zw {
    reverse_proxy localhost:8080
}
```

### 2. Set up the server (one command)
On the fresh Ubuntu server, after pointing your domain at it:

```bash
curl -fsSL https://raw.githubusercontent.com/wenslauskc/tengesa-pos/main/deploy/install-server.sh -o install-server.sh
sudo bash install-server.sh pos.yourbusiness.co.zw
```

This installs Node.js 22 and Caddy (automatic HTTPS), puts the code in `/opt/tengesa-pos` and the data in `/var/lib/tengesa`, starts the server, and switches on **automatic updates**. At the end it prints your admin password.

### Shops running it on their own computer (localhost)
You run **one central server** (above). It holds the licences, payments, the kill switch, your admin page, and the backup of every shop's data. Each shop runs the till on its own Ubuntu computer and points it at your server:

```bash
curl -fsSL https://raw.githubusercontent.com/wenslauskc/tengesa-pos/main/deploy/install-server.sh -o install-server.sh
sudo bash install-server.sh shop https://pos.yourbusiness.co.zw
```

- The shop opens `http://localhost:8080` in Chrome and installs it. It starts with the computer.
- The shop computer has **no admin page and no licence keys**. Licence checks, payments and sync all go to your server, so **you keep the kill switch**.
- With no internet the shop keeps selling (within the offline allowance you set in Admin), and everything syncs when it's back.
- It updates itself from GitHub every 5 minutes when online, the same as your server.
- Only that computer can use it. Phones and other tills can't connect to it over Wi-Fi. They open your central https link instead, and all of them sync together.

`sudo bash install-server.sh local` runs a complete server (with its own admin) on one computer. Use it only for testing or for your own shop: whoever runs it controls its kill switch.

## Updates: push once, every shop updates itself
Shops never install anything and nobody visits them. There is one server (yours) and every till loads the app from it.

1. **You push to GitHub `main`** (first set a new version with `./deploy/release.sh 1.4.2`).
2. **Your server checks GitHub every 5 minutes.** It pulls the new code, runs the tests and restarts. If a test fails, it stays on the old version, so a bad push can't take the shops down.
3. **Every till checks in with the server every minute.** When the server has a newer version, the till downloads it in the background and keeps working (offline too).
4. **The till switches over at a quiet moment:** no sale in progress, no window open, nobody typing. It reloads by itself (about a second) and shows "Tengesa POS was updated to version …". A sale in progress is never interrupted.

In the admin, each device shows its version, and **"updating to v…"** if it hasn't switched yet. A till that is offline updates the next time it gets internet.

Useful commands on the server:

```bash
journalctl -u tengesa-update -n 50     # update history
sudo systemctl start tengesa-update    # update right now instead of waiting
journalctl -u tengesa -f               # server log
```

**Don't give shops the laptop test package** (`dist/TengesaPOS.zip`). It's only for trying the system on your own computer. Shops just open your https link.

### 3. Connect Paynow (to receive real money)
1. Sign up at paynow.co.zw as a merchant and complete KYC.
2. Go to **Receive Payments → New Integration**, then copy the Integration ID and Key into `.env` (`PAYNOW_INTEGRATION_ID`, `PAYNOW_INTEGRATION_KEY`).
3. Set `PAYNOW_AUTH_EMAIL` to your Paynow account email and `PUBLIC_URL` to your https address.
4. Restart. The admin dashboard stops showing "Demo payments mode".
5. Test with Paynow's test numbers (0771111111 = success, 0773333333 = cancelled) before going live.

### 4. Set your prices & support number
In Admin → **Settings**, set the plan prices (defaults: Starter $8, Business $15, Pro $25 per month; yearly = 10 months' price), trial days, grace days, offline allowance, and **your WhatsApp support number**. Shops see that number on the lock screen.

### 5. Back up these files
`server/data/` holds everything. **`license-private.pem` matters most:** if you lose it, every shop's license stops validating and they all have to check in again. The server keeps 30 days of daily snapshots in `server/data/backups/`. Copy that folder off the server regularly.

## Security

What protects you and the shops (each item is covered by `npm test` or was attacked in testing):

- **Licences can't be faked.** Each one is signed with your private key (ECDSA P-256), which never leaves your server. Changing even one character of a licence, for example to "paid for 30 years", makes the till reject it.
- **Your admin can't be guessed.** The password is random, 12 characters, made at install. After 8 wrong tries an address is blocked for 10 minutes. A faked address header doesn't get around the block: the server only believes it when it comes from Caddy on the same machine.
- **Shops can't see each other.** Every till has a secret key, and the server checks it on every sync. A key only works for its own shop.
- **Joining a shop needs more than IDs.** A code for linking a new till can only be made with a real till's secret key, so the shop and till IDs printed on offline licences aren't enough. Wrong codes are rate-limited per address and across the whole server.
- **The kill switch holds.** A switched-off shop can't sync, and its tills can't sign up for a fresh free trial. Each phone number gets one free trial.
- **Fake payments don't count.** Paynow messages must carry Paynow's signature (hash) and the right amount.
- **No injected code.** Every name (products, customers, shops) is shown as plain text. A strict Content-Security-Policy only lets the app's own script files run, and the pages can't be shown inside another website (clickjacking).
- **Your private files can't be downloaded.** The signing key, admin password and `.env` are outside the web folders, and requests like `../` are refused. Requests larger than 8 MB are refused.

Know the limits:

- **Use a strong admin password on a real server.** `admin123` in `packaging/test.env` is for testing on your own laptop only.
- **The kill switch works by locking.** Software that works offline has to run on the shop's own device. A skilled person who controls that computer could, in theory, change the app's files there so the lock screen never shows. They would still lose sync, updates, backups to your server and support, and they could not fake a licence. Every offline POS shares this limit.
- **Staff PINs are 4 digits.** They stop the wrong person at the till, and wrong guesses are slowed down. They are not meant to stop someone who has full control of the device.
- **Keep the server updated.** `install-server.sh` sets up the firewall. Run `apt upgrade` now and then.

## How till sync works
- Every change is saved on the till first and put in a queue. When there's internet, the queue goes to your server and other tills' changes come back (about every 20 seconds, and straight away after a change). The top bar shows **Synced**, **N waiting** or **Offline**.
- **Stock and debts never get overwritten.** Tills share stock movements and account entries, and each till adds them up. If two tills sell the last 3 loaves while offline, both sales count and stock shows −1, so the owner can see it.
- **Other edits** (a price, a customer's phone number, a staff PIN): the newest edit wins.
- **Cash-up is per till**, so each cashier counts their own drawer. Reports show the whole shop, with a **By till** breakdown.
- **Start fresh** (Settings → Data) clears the shop on every till. The owner must be online, and a backup downloads first.
- A suspended or unpaid shop can't sync. Each till has its own secret key, and revoking a device in the admin cuts it off.
- **Privacy:** synced shop data (sales, customers, products) is stored on your server in `server/data/sync.db`. Tell shops this, keep the server secure and back it up.

## Getting shops onto it
- The shop opens your link in Chrome and taps **Install** (or uses the menu → "Add to Home screen").
- **Second till:** the shop needs the Business or Pro plan (Starter allows 1 device). On device 1 go to Settings → Subscription → **+ Add a till or phone**. On device 2 choose "Link to my shop" and enter the code. The new till downloads the shop and asks for a staff PIN.
- **Shop with no internet at all:** they send you the Device ID shown on the screen. You click **Offline license** in the admin and send the text back on WhatsApp, and they paste it in.
- **Pays you directly** (cash or EcoCash to your number): Admin → shop → Record payment, or sell them a voucher code.

## Project layout
```
app/                 POS app (plain HTML/CSS/JS, no build step)
  js/main.js         startup, setup wizard, login, lock screen, navigation
  js/sell.js         sell screen, checkout, receipts
  js/license.js      offline license checks + check-in (kill switch client)
  js/db.js           on-device storage (IndexedDB) + sync queue
  js/sync.js         till-to-till sync
  js/home.js         owner dashboard
  js/approve.js      manager PIN approval
  js/codes.js        product codes, barcodes, labels
  js/quotes.js       quotations (make, print A4, WhatsApp, turn into sale)
  js/update.js       automatic updates on each till
  js/icons.js        line icons
  js/...             products/stock, customers, reports, settings
  sw.js              offline caching
server/
  server.js          API: register, check-in, payments, vouchers, admin
  lib/license.js     license signing
  lib/paynow.js      Paynow integration
  lib/sync.js        sync store (SQLite)
  admin/index.html   your admin dashboard
  shop.js            shop-computer server: serves the till, forwards to your central server
  test/              automated tests
deploy/
  install-server.sh  one-time Ubuntu server setup (HTTPS + auto-updates)
  auto-update.sh     pulls from GitHub, tests, restarts (every 5 min)
  release.sh         set a new app version before pushing
```

## Ideas for next versions
- ZIMRA fiscal device (FDMS) integration for VAT-registered shops.
- Shona and Ndebele translations.
- SMS reminders for shops with no WhatsApp.
- A reseller/agent commission dashboard.
