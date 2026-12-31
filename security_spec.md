# Security Specification — victkttr Firestore Rules (Phase 0 TDD)

## 1. Data Invariants
1. **Default Deny**: All unspecified paths under `/databases/{database}/documents` are denied for both reads and writes.
2. **Public vs. Draft Isolation**: Unauthenticated visitors can only read `/gallery_items/{itemId}` where `resource.data.visibility == 'published'`. Draft items are strictly readable only by the verified gallery owner (`isAdmin()`).
3. **Exclusive Ownership Mutation**: Only the verified gallery owner (`email == 'victorhugo.jesusbraga01@gmail.com' && email_verified == true` or verified record in `/admins/{uid}`) may create, update, or delete `/gallery_items` or `/site_profile`.
4. **No Privilege Escalation**: `/admins/{adminId}` is write-denied from all client SDK calls.
5. **Temporal & Schema Integrity**: Every create/update enforces exact key sets (`hasAll` + `hasOnly`), string length bounds matching `firebase-blueprint.json`, array size <= 10, immutable `ownerId` and `createdAt`, and server timestamps (`request.time`).

## 2. The "Dirty Dozen" Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Unauthenticated Create**: Anonymous visitor creates a document in `/gallery_items/fake_1`.
2. **Unverified Admin Email Spoof**: Authenticated user with `email: 'victorhugo.jesusbraga01@gmail.com'` and `email_verified: false` attempts to update `/site_profile/main`.
3. **Non-Owner Authenticated Write**: Regular Google user (`other@example.com`, verified) attempts to create or delete `/gallery_items/item_1`.
4. **Draft Leak via List Query**: Unauthenticated visitor runs `getDocs(collection(db, 'gallery_items'))` without filtering `where('visibility', '==', 'published')`.
5. **Draft Leak via Direct Get**: Unauthenticated visitor reads `/gallery_items/draft_item_1` where `visibility == 'draft'`.
6. **Shadow Field Injection**: Admin sends a create payload on `/gallery_items/item_2` containing an unexpected ghost key `isFeatured: true`.
7. **ID Poisoning**: Admin attempts to create `/gallery_items/` with a malformed 200-char ID containing invalid characters (`../hack`).
8. **Resource Exhaustion / Oversized Caption**: Admin attempts to write a `caption` > 1000 characters or `tags` array with 15 elements.
9. **Identity Spoofing**: Admin attempts to create a `gallery_items` doc with `ownerId: 'different_uid'` (`!= request.auth.uid`).
10. **Immutable Field Tampering**: Admin attempts to update `createdAt` or `ownerId` or `type` on an existing gallery item.
11. **Client Timestamp Forgery**: Admin attempts to create a document with a backdated client timestamp (`createdAt != request.time`).
12. **Self-Admin Escalation**: Any user attempts to write `/admins/{theirUid}` with `{ role: 'admin' }`.
