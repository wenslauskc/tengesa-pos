# VAT and ZIMRA fiscalisation

## What Tengesa does today

**VAT**
- Each product is Standard, Zero-rated or Exempt (product form, shown when a VAT rate is set).
- VAT is worked out per type on every sale. A discount on the whole sale is shared across the types.
- Each sale stores its VAT split and the VAT rate at the time of sale, so later rate changes don't rewrite history.
- Receipts print as **TAX INVOICE** when the shop has a VAT number and rate. They show the VAT split and, for company buyers, the buyer's name, address, TIN and VAT number (Customers → Tax details).
- A refund is a **credit note** (`CN-<receipt no>`) against the original receipt. Its VAT is taken off in the month of the refund.
- Expenses can carry the VAT from a supplier's tax invoice, with the supplier's name and VAT number (input VAT).
- **Reports → VAT report:** output VAT, credit notes, input VAT and net VAT for a month. It can be printed, or exported as CSV with every invoice and credit note.
- "Delete all shop data" is turned off for VAT-registered shops.

**Fiscal records** (Settings → ZIMRA, switched on per till)
- Each till is its own fiscal device, with the ZIMRA device ID typed in once.
- Sales happen inside a **fiscal day**. It opens with the first sale and closes from the ZIMRA tab, or by itself on the first sale of the next day. Closing prints a fiscal day report.
- Every invoice and credit note gets a **day counter** and a **global number** that never repeats.
- Every record includes the SHA-256 hash of the record before it. **Check records** walks this chain and reports any receipt that was removed or changed.
- The receipt prints the fiscal day, counters, device ID and a verification code.
- Records wait in a queue, shown as "Waiting for ZIMRA", and are sent after each sync once connected.

## What is needed to go live with ZIMRA FDMS

Only the shop-system owner can do these steps:

1. Apply to ZIMRA to have Tengesa approved as fiscalisation software, and get the FDMS technical specification and test environment access.
2. Register each till as a device to get its device ID and certificate. Keep certificates on the Tengesa server, never in the browser.
3. Fill in the `fdms` adapter in `app/js/fiscal.js` (`openDay`, `submitReceipt`, `closeDay`). Have it call a new server route that signs and forwards to FDMS using the device certificate.
4. Print ZIMRA's QR code on the receipt from the response (`sale.fiscal.zimra`).
5. Pass ZIMRA's tests, then set `fdms.connected = true`.

The data each call needs (device, day number, counters, date, currency, totals, tax per rate, previous-receipt hash) is already stored on every sale.

## Check with your accountant
- The VAT rate (Settings → Currencies & VAT) and which of your products are zero-rated or exempt.
- The current VAT registration threshold, and how long records must be kept.
