# Security Specification & Payload-First TDD (`security_spec.md`)

## 1. Architecture & Data Invariants
1. **No Global Enumeration**: Top-level collections `/nameRegistry` and `/vaults` strictly deny `list` queries (`allow list: if false`). No client can list accounts, names, or vaults.
2. **Cryptographic Capability Isolation**: Every user's cloud vault lives at `/vaults/{vaultId}` where `vaultId` is a 256-bit lowercase hex string (`^[a-f0-9]{64}$`) derived client-side via PBKDF2-HMAC-SHA256 (100,000 iterations) from `(normalizedName, password)`. Subcollections (`items`, `history`, `cooldowns`) require the parent `/vaults/{vaultId}` to exist and be `ACTIVE` (Master Gate).
3. **Atomic Registration**: Creating `/nameRegistry/{nameKey}` is immutable (no update/delete). Creating `/vaults/{vaultId}` atomically verifies `existsAfter(/databases/$(database)/documents/nameRegistry/$(incoming().nameKey))` and locks `role == 'USER'` and `accountStatus == 'ACTIVE'`.
4. **Strict Schema & Volumetric Bounds**: Every document enforces `hasAll` + `hasOnly` on `create`, `affectedKeys().hasOnly(...)` + full entity blueprint re-validation on `update`, strict `.size()` limits on all strings/arrays (items `imageDataUrl <= 450000`, `itemIds.size() <= 5`), and server `request.time` validation on timestamps.
5. **Immutable Ownership & Timestamps**: `vaultId`, `nameKey`, `role`, `accountStatus`, and `createdAt` cannot be modified by clients after creation.

## 2. The "Dirty Dozen" Adversarial Payloads (All MUST fail with PERMISSION_DENIED)
1. **List All Vaults**: `list /vaults` -> DENIED (`allow list: if false`).
2. **List Name Registry**: `list /nameRegistry` -> DENIED (`allow list: if false`).
3. **Privilege Escalation on Create**: Create `/vaults/{vaultId}` with `role: "SUPER_ADMIN"` -> DENIED (`data.role == 'USER'`).
4. **Shadow Field Injection on Vault**: Create `/vaults/{vaultId}` with extra ghost key `isVerified: true` -> DENIED (`hasOnly`).
5. **Orphaned Vault Without Name Claim**: Create `/vaults/{vaultId}` without atomically creating `/nameRegistry/{nameKey}` -> DENIED (`existsAfter`).
6. **Overwrite Existing Name Claim**: Update or delete `/nameRegistry/{nameKey}` -> DENIED (`allow update, delete: if false`).
7. **ID Poisoning**: Create `/vaults/short_id` or `/vaults/{vaultId}/items/bad$id/path` -> DENIED (`isValidHex64` / `isValidId`).
8. **Cross-Vault Item Injection**: Create `/vaults/{vaultA}/items/{itemId}` with `vaultId: vaultB` -> DENIED (`data.vaultId == vaultId`).
9. **Oversized Image / Denial-of-Wallet**: Create item with `imageDataUrl` > 450,000 chars or `name` > 120 chars -> DENIED (`.size()`).
10. **Forged Timestamp**: Create `/vaults/{vaultId}` with client-forged `createdAt != request.time` -> DENIED (`request.time`).
11. **Value Poisoning on Update**: Update item `category` to `"invalid_cat"` or `name` to a boolean -> DENIED (`isValidWardrobeItem(incoming())`).
12. **Array Overflow on History**: Create `/vaults/{vaultId}/history/{id}` with `itemIds` containing 20 elements or non-string element -> DENIED (`itemIds.size() <= 5 && itemIds[0] is string`).
