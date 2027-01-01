# PWX Records Dashboard — Security Specification

## 1. Data Invariants
1. **Default Deny**: Unmatched Firestore paths deny all reads and writes.
2. **Verified Identity**: All writes require `request.auth != null && request.auth.token.email_verified == true`.
3. **Owner & Admin Boundaries**:
   - Artists can only read/write their own `users/{uid}`, `users/{uid}/private/info`, `releases`, and `payouts`.
   - Only verified admin (`powerxeditsbusines@gmail.com` with `email_verified == true` or UID present in `/admins/{uid}`) can list all releases/payouts, set earnings/streams/UPC/ISRC, approve/pay payouts, or write `workerStatus`.
4. **Immutable Ownership & Timestamps**:
   - `ownerId` and `createdAt` can never change on update.
   - `createdAt == request.time` on create; `updatedAt == request.time` on create/update.
5. **PII Isolation**:
   - Emails, legal names, and payout destinations live exclusively in `users/{uid}/private/{docId}` and `payouts/{payoutId}`, strictly restricted to owner or admin.
6. **System-Only Fields**:
   - Non-admin artists must initialize `status: 'pending_push'`, `streams: 0`, `earningsGbp: 0`, `workerNote: ''`, `upc: ''`, `isrc: ''`, `spotifyUrl: ''`, `appleMusicUrl: ''` on release create and cannot alter earnings, streams, or mark a release `'live'`.
   - Non-admin artists must initialize payout `status: 'requested'`, `adminNote: ''` and cannot mark payouts `'approved'` or `'paid'`.
7. **Strict URL & Array Bounds**:
   - `audioUrl` and `artworkUrl` must start with `https://` and stay within 500 characters.
   - `trackTitles` bounded to `1 <= size <= 20` with first element type-checked as `string`.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Identity Spoofing (Create Release)**: Artist A submits `ownerId: "artistB_uid"`. Expected: `PERMISSION_DENIED`.
2. **Self-Approved Live Release**: Artist submits `status: "live"`, `streams: 999999`, `earningsGbp: 5000`. Expected: `PERMISSION_DENIED`.
3. **Shadow Field Injection**: Artist sends extra field `isAdmin: true` or `verified: true` on `users/{uid}`. Expected: `PERMISSION_DENIED`.
4. **Email Spoofing Admin**: Caller token has `email: "powerxeditsbusines@gmail.com"` with `email_verified: false`. Expected: `PERMISSION_DENIED`.
5. **PII Cross-Read**: Artist A runs `get` on `/users/artistB/private/info`. Expected: `PERMISSION_DENIED`.
6. **Blanket List Scraping**: Artist A runs unfiltered `list` on `/releases` or `/payouts`. Expected: `PERMISSION_DENIED`.
7. **Self-Paid Payout**: Artist updates own payout doc to `status: "paid"`. Expected: `PERMISSION_DENIED`.
8. **Negative/Zero Payout**: Artist submits `amountGbp: -50` or `amountGbp: 0`. Expected: `PERMISSION_DENIED`.
9. **XSS Scheme Injection**: Artist submits `audioUrl: "javascript:alert(1)"` or `artworkUrl: "data:text/html,..."`. Expected: `PERMISSION_DENIED`.
10. **ID Poisoning**: Attacker writes document ID containing spaces or 500 junk characters. Expected: `PERMISSION_DENIED`.
11. **Terminal State Tampering**: Artist edits a release whose status is already `'live'` or `'taken_down'`. Expected: `PERMISSION_DENIED`.
12. **Client Timestamp Forgery**: Artist submits `createdAt` or `updatedAt` in the past/future instead of `request.time`. Expected: `PERMISSION_DENIED`.
