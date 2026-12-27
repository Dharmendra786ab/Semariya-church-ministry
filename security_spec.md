# Semariya Church Ministry — Security Specification (Phase 0 TDD)

## 1. Core Data Invariants
1. Every newly registered user can ONLY create their `users/{uid}` and `publicProfiles/{uid}` with `role == 'member'` and `status == 'active'`. Privilege escalation to `pastor`, `admin`, or `super_admin` is blocked.
2. `dharmendrakumarbanshal@gmail.com` with `email_verified == true` is the bootstrapped Super Admin. Unverified emails never receive elevated privileges.
3. PII (`email`, `mobile`, `address`) lives in `users/{uid}` and is readable ONLY by the document owner or verified Admin/Pastor/Super Admin.
4. Private prayer requests (`isPrivate == true`) are readable ONLY by the owner or verified Pastor/Admin/Super Admin.
5. Financial donation and tithing records (`donations/{id}`) cannot be deleted by regular members or marked `successful` by members on creation. Members can create records strictly with `status == 'pending'`.
6. Conversation messages are strictly scoped to users listed in the parent conversation's `participantIds` array (bounded `<= 50`) or Admin for moderation.
7. Every string field is bounded by `.size()`, every document ID is validated by `isValidId()`, and timestamps use server time `request.time`.

## 2. The Dirty Dozen Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Self-assigned Admin**: Creating `users/{uid}` with `role: "super_admin"`.
2. **Email spoofing**: Reading `donations` with `email: "dharmendrakumarbanshal@gmail.com"` and `email_verified: false`.
3. **PII scrape**: Member A attempting `get` or `list` on `users/{memberB}`.
4. **Private prayer leak**: Member A attempting to read `prayerRequests/{id}` where `isPrivate == true` and `ownerId != memberA`.
5. **Fake donation verification**: Member creating `donations/{id}` with `status: "successful"`.
6. **Unauthorized financial deletion**: Member attempting `delete` on `donations/{id}`.
7. **Shadow field injection**: Updating `prayerRequests/{id}` with extra field `isVerified: true`.
8. **ID poisoning**: Creating `sermons/{1500-char-id}` with invalid characters.
9. **Unauthorized role assignment**: Member writing `userRoles/{uid}` to grant `admin`.
10. **Cross-user bookmark theft**: Reading `bookmarks/{id}` where `ownerId != request.auth.uid`.
11. **Chat eavesdropping**: Reading `conversations/{convId}/messages/{msgId}` when not in parent `participantIds`.
12. **Tampering with audit log**: Member deleting or updating an existing `activityLogs/{logId}` entry.
