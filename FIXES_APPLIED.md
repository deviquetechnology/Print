

5. Added `download` behavior to the landing-page and shop-dashboard buttons.

## PDF Studio Feature Implementation

8. Added native thumbnail drag-and-drop page reordering; the existing Move Earlier / Move Later controls remain available.
9. Added Safe Text Correction overlay workflow: draw a correction area, enter replacement text, and generate a new PDF with the old area covered in white and the replacement text rendered over it.
10. Added click-to-remove for correction overlays and preserved the original customer file unchanged.
11. Text correction intentionally uses a redaction/overlay approach rather than pretending to rewrite the original PDF text layer. This is reliable for scanned PDFs, photos, and mixed PDFs.
12. Production client build passed after these changes with `npm run build`.

## 27 Dec 2026 fixes
- Captcha no longer contains the answer as text.
- Failed or late Razorpay payments can be completed; payment + plan are saved in one transaction.
- A 100% coupon works once per shop (discount coupons unchanged); max uses is enforced atomically for free activations.
- Live updates refuse replaced / logged-out sessions.
- Customer payment screenshot goes to disk, with an IP-only limit.
- Push subscriptions accept only Google, Mozilla, Apple and Windows push services.
- Non-English upload file names are read as UTF-8. Plan days come from the purchased snapshot.

Check: `cd server && npm run test:fixes`, then `npm test` and `npm run smoke` after `npm ci`.
