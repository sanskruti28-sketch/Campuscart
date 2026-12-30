# CAMPUS CART — Realtime and External Integrations

**Documentation file:** 11 / 15  
**Stack:** Socket.IO, Supabase Storage, Node.js/Express, React/Vite, MongoDB Atlas  
**Audience:** The single implementation agent responsible for the complete MERN application

Implement persistent realtime messaging, application notifications, protected image storage/delivery, transactional email, and consent-based external contact. Follow Files 6–9 for workflows, schema, APIs and security. Razorpay is governed by `PAYMENT_INTEGRATION.md` (File 10); this document covers its notifications but never performs payment verification through Socket.IO.

## 1. Integration boundaries and choices

| Integration | Responsibility | Source of truth |
| --- | --- | --- |
| Socket.IO | Low-latency chat and state-change signals | MongoDB messages, notifications, orders and listings |
| Supabase Storage | Validated listing/avatar image storage in the private `product-images` bucket | Authorized database asset references and protected backend delivery |
| Email adapter | College verification, password reset, security notices | AuthChallenge and durable outbox |
| WhatsApp/email contact | Consented, user-initiated communication | Current seller privacy settings and permitted context |
| Razorpay | Simulated checkout only | Trusted provider reconciliation and local Order (File 10) |

Attach Socket.IO to the existing Express HTTP server. Reuse domain services and MongoDB transactions across REST, sockets and workers. Start with one application instance and default in-memory Socket.IO adapter; all durable business content lives in MongoDB, never socket memory.

**Explicit refinements to Files 7–9:** add `Conversation.lastSequence` (default 0), `Message.sequence` (positive integer), and participant read cursor map entries storing `lastReadSequence` (default 0). Allocate sequence and insert the message in a guarded transaction; unique index `{conversationId:1, sequence:1}`. Keep the original client retry-ID index/timestamps; use sequence for chat ordering and page-based recovery. Include `sequence` in the Message DTO and derive the participant read cursor from the stored message ID. This prevents timestamp-based recovery from skipping late-committed concurrent data.

Store stable Supabase Storage object metadata (`publicId` path, `assetId`, `version`, dimensions, `format`, protected `secureUrl`) in existing image/avatar/order snapshot references; never persist temporary signatures or public object URLs. Use protected backend media streaming as the delivery model so direct bucket access stays denied. Section 6 specifies the media routes and DTO interpretation. Upload operations are recorded in `Upload` with actor/key uniqueness, digest, path and state for recovery; cleanup is queued through outbox events. Reconcile these refinements in models, API, frontend and tests, not separate competing schemas.

SMTP via Nodemailer is the suggested provider-neutral adapter; approved provider/sender, college domain (`tcetmumbai.in` configured by default), Supabase project/private bucket credentials and account privileges are not supplied and must be configured/verified. No new roles, public image assets, automatic WhatsApp messages or live payment/payout functionality.

```mermaid
flowchart LR
    UI[React marketplace] <-->|REST| API[Express API]
    UI <-->|Authenticated events| IO[Socket.IO]
    API --> DS[Shared domain services]
    IO --> DS
    DS --> DB[(MongoDB)]
    DS --> Media[Media adapter]
    Media --> CL[Supabase Storage private product-images bucket]
    DB --> W[Durable outbox]
    W --> IO
    W --> Email[Email adapter]
    W --> CL
    UI --> Contact[User-initiated contact links]
    RP[Razorpay Test] --> Hook[Verified webhook route]
    Hook --> DS
```

## 2. Socket.IO lifecycle and authorization

- Use maintained compatible v4 server/browser client and path `/socket.io`, default namespace. Reverse proxy supports polling and WebSocket upgrade. Prefer same origin (Vite dev proxy); separate origin requires exact allowlist and explicit origin validation for handshake/upgrade using server request authorization, not CORS alone. Reject untrusted/missing browser Origin; test clients use approved test configuration. WSS/HTTPS outside localhost development.
- After auth login/refresh, connect with `auth: {accessToken}` (access JWT from memory). No token in URL, room ID or persistent web storage; refresh cookie is not socket authentication. Handshake middleware verifies JWT, Session and current User per File 9. Revalidate expiry, revocation, account eligibility, role, membership/action on every protected event. Fail closed on unavailable authentication state.
- Track socket IDs by trusted userId and sessionId. Disconnect affected sockets on logout, password reset, suspension, revocation, and access-token expiry; check idle connections periodically (initial 30s). Recheck recipient authorization prior to sensitive delayed outbound dispatch; no protected event to expired/suspended/unrelated socket.
- Refresh via REST with File 9 CSRF/rotation flow; reconnect with fresh JWT. Use one client instance per active tab, register listeners once, remove on unmount and disconnect/reset on user change. No old token reconnect loop.
- Limit handshake, join/read/send rates, connections and event payload size (default 16 KB), bound retry queue, validate event schema and allowed names. No private text, credential or signature in logs.

| Server-managed room | Membership |
| --- | --- |
| `user:<userId>` | Authenticated user only; private notifications and per-user status updates |
| `conversation:<conversationId>` | Authorized actual participants on join; active chat |
| `session:<sessionId>` | Internal session tracking/revocation only |

Clients supply conversationId, never arbitrary room name, user/recipient ID or admin room. Room membership is routing, not permission. Admin sees reported message evidence through scoped report review, not unrestricted chat rooms. Validate current conversation/participant/listing/order relationship before joining, reading, attaching context or sending. A seller may start chat with actual buyer from linked order; another eligible student may start from a visible listing. No own-listing conversation or arbitrary user directory. Restricted/inactive context blocks new send; historical retrieval only as authorized, with removed content redacted.

## 3. Realtime contract

REST and socket commands share same service, validators, IDs, object checks, persistence and DTOs. Existing REST conversation/message/read endpoints and error codes in File 8 remain authoritative.

### Client → server

| Event | Payload | Acknowledgment data |
| --- | --- | --- |
| conversation:join | {conversationId} | {conversationId,lastSequence,joined:true} after membership check |
| conversation:leave | {conversationId} | {conversationId,joined:false}; safe no-op |
| message:send | {conversationId,clientMessageId,body} | {message:MessageDTO,replayed:boolean} after commit |
| conversation:read | {conversationId,lastReadMessageId} | {conversationId,lastReadMessageId,lastReadSequence,unreadCount} |

Ack: `{success:true,data:{...},meta:{requestId,serverTime}}` or `{success:false,error:{code,message,details:[]},meta:{requestId,serverTime}}`. Use File 8 symbolic codes, not HTTP status in socket payload. On handshake failure emit safe connect_error code; no raw exception/token.

### Server → client (post-commit signals)

| Event | Projection | Recipient |
| --- | --- | --- |
| message:new | Saved MessageDTO with id, sequence and redacted body as appropriate | Authorized joined conversation sockets |
| conversation:updated | Recipient-specific ConversationDTO or {conversationId,lastSequence} requiring refetch | Participant user rooms including background tabs |
| notification:new | Persisted NotificationDTO with id | Intended authorized user |
| order:updated | {orderId,version} | Eligible actual order parties; refetch authorized status |
| listing:updated | {listingId,status,version} | Seller; refetch authorized listing |
| session:invalidated | {reasonCode}, safe hint then disconnect | Affected session/user |

User-specific projections require per-recipient emit/filter; never broadcast one participant's unread count or private fields to both. Deduplicate events by saved id/resource version. Invalidation signal best-effort; server disconnection/current auth is enforcement. No payment status mutation/checkout result, listing approval, order transition or admin action through sockets. Use REST guarded services.

Send example:

```json
{
  "conversationId": "65a000000000000000000020",
  "clientMessageId": "091da985-06ba-42d5-8035-11dfee4581a1",
  "body": "Is the textbook still available?"
}
```

Saved ack example:

```json
{
  "success": true,
  "data": {
    "message": {
      "id": "65a000000000000000000021",
      "conversationId": "65a000000000000000000020",
      "senderId": "65a000000000000000000030",
      "clientMessageId": "091da985-06ba-42d5-8035-11dfee4581a1",
      "body": "Is the textbook still available?",
      "sequence": 18,
      "status": "VISIBLE",
      "createdAt": "2026-01-01T10:00:00.000Z"
    },
    "replayed": false
  },
  "meta": {
    "requestId": "req_example",
    "serverTime": "2026-01-01T10:00:00.000Z"
  }
}
```

## 4. Persistent messaging and recovery

```mermaid
sequenceDiagram
    actor A as Student A
    participant API as Socket or REST
    participant M as Message service
    participant DB as MongoDB
    participant W as Outbox worker
    actor B as Student B
    A->>API: Send with stable clientMessageId
    API->>M: Authenticate and validate
    M->>DB: Transaction and retry ID check
    M->>DB: Increment sequence, insert message and outbox
    DB-->>M: Commit
    M-->>A: Saved message acknowledgment
    W->>DB: Claim event and authorize targets
    W-->>B: Message and/or conversation update
    B->>M: Read through viewed message ID
    M->>DB: Update monotonic cursor
```

### 4.1 Write path

1. Create/reuse Conversation by listing and sorted student pair (unique participantKey); seller matches listing, no arbitrary participants. Validate active eligibility, listing/order context and conversation state. Plain text only, nonempty, bounded 2,000 chars. No rich HTML, file attachments, payment commands, automated messages or arbitrary embedded resources.
2. Client generates UUID-like clientMessageId once per user send, shows optimistic sending state in memory. Retry REST or socket with same ID and identical normalized text; do not allocate new ID just because acknowledgment was lost.
3. Transaction checks unique (conversationId, senderId, clientMessageId); identical authorized replay returns saved Message, altered content conflicts. On genuine new message increment Conversation.lastSequence in same transaction as insert Message.sequence and update lastMessageId/At/outbox. Conditional write/unique sequence index serialize committed messages; aborted transaction cannot consume an uncommitted position. Never emit before commit.
4. Ack only after durable commit. Outbox emits afterward, possibly before/after ack. UI deduplicates stable id and sender clientMessageId, replaces optimistic bubble, orders by sequence. Show saved versus pending/error, not inferred recipient read/delivery. No unrequested read receipts, presence or typing requirements.
5. Ack timeout (initial 8s): show pending/retry, bounded backoff, REST fallback POST /conversations/:id/messages with same clientMessageId. Offline unsent drafts in memory, explicit retry; don't persist private chat in localStorage or claim delivery. Permanent auth denial stops attempts.

### 4.2 History and read cursors

File 8 message history uses page-number pagination (`page`/`limit`): page 1 is the newest page, each page is returned ascending by sequence, and metadata supplies `page`, `limit`, `total`, `totalPages` and `hasMore`. Reconnect/recovery fetches newest pages until it overlaps known message IDs, so no message is skipped or duplicated without trusting socket delivery. Index `(conversationId, sequence)`. Remove moderated body through a redacted placeholder where historical visibility is allowed; retain sequence for gap detection. Fetch/redact old content after a moderation signal.

Read cursor moves only forward to an actual authorized message; map stored message ID to sequence, not client-specified position/time. Do not mark read merely on push receipt; mark through actual rendered message visible in active chat. Unread count = incoming visible messages with sequence above participant cursor, excluding own and removed messages. Unread conversations = participant conversations with unreadCount>0. Derive from current persistent data for MVP, with bounded indexed aggregation, not duplicate counter truth. Multi-tab read must not move cursor backward.

### 4.3 Reconnect and catch-up

Socket.IO guarantees packet order within its connection but default arrival is at-most-once. Worker repeats may also produce application duplicates. Persisted messages and REST are authoritative.

1. Authenticate fresh connection; join room first, register listener, buffer live messages and obtain lastSequence watermark after join.
2. On initial chat opening use latest history page. On reconnect fetch newest pages until reaching a known message ID (or the oldest page), merge with live events by stable id/sequence, and rely on backend authorization. This prevents missed-message fetch/join races even if worker dispatch is out-of-order.
3. On app reload without anchor, refetch current history, conversations/unread, notifications and order/listing state. Refetch on reconnect/tab regain; no assumption that socket delivers everything missed. On connection loss display reconnecting and provide REST fallback; bounded backoff with jitter.
4. Use fresh access token after REST refresh; stop on permanent auth failure. Optional native Socket.IO connection-state recovery is not a durable replay solution: if enabled later, still revalidate auth/rooms, do not skip middleware, and always reconcile history.

### 4.4 Scale boundary

MVP one application/socket instance; no Redis required. Before horizontal scale approve compatible shared adapter (evaluate MongoDB adapter or other supported option), sticky routing for HTTP long polling, cross-node broadcast, worker emission and revocation, shared rate limits. Test cross-instance permission and delivery recovery before enabling. File 14 records topology choice.

## 5. Notifications and email delivery

### 5.1 Durable in-app notifications

File 7 outbox record committed alongside domain change; worker uses conditional leaseToken/leaseUntil, attempts and retry backoff. Upsert Notification with unique recipient/dedupeKey, then emit after persistence. Worker can crash after sending: retry may emit duplicate, client dedupes saved ID and refetches counts. No exactly-once network claim.

| Event | Target and safe content |
| --- | --- |
| Listing submission/moderation | Seller; status and safe feedback, admin queue updates |
| Reservation created/expired/cancelled | Buyer and seller; safe item/order context |
| Order confirmation/completion | Parties; current order status |
| Test payment result/review | Relevant parties; **simulated**, not seller funds |
| New message | Other authorized participant only; safe prompt rather than private message body |
| Report submitted/resolved | Reporter/affected parties as permitted; protect identity/evidence |
| Account/security action | Affected user; restricted, safe guidance |

Dedupe key per recipient and business transition, e.g. order ID/version + event type or message ID. Authorize target at generation, delivery, notification retrieval and clicked destination; suppress/redact inaccessible content. Notifications contain allowed targetType/id, not arbitrary URL. Use File 8 inbox/read/read-all APIs; mark read-all through server cutoff, idempotently. Notification unread is separate from conversation unread. Order/listing events invalidate UI cache; client loads truthful status via REST.

Recover stale outbox leases, bounded exponential retry (initial 5s to 5min, max 10 attempts/configurable). On exhausted retry surface DEAD_LETTER operational queue. Consumers idempotent; keep minimal IDs/safe metadata, avoid unbounded payload. Domain state committed never rolled back because email or socket delivery failed.

### 5.2 Transactional email

Choose approved SMTP provider (Nodemailer adapter default), not hardcoded personal account. Configure authorized sender with appropriate domain verification and SPF/DKIM/DMARC as applicable; do not assume TCET authorizes app to send as institution. Require valid TLS/STARTTLS, secure credentials, bounded network deadlines and test/sandbox recipients.

| Template | Recipient / content |
| --- | --- |
| EMAIL_VERIFICATION | Eligible pending email; one-use expiring link, re-enter chosen registration password, ignore unsolicited message |
| PASSWORD_RESET | Eligible recovery mailbox; one-use expiring link, ignore unsolicited reset |
| PASSWORD_CHANGED | Account email; safe notice and support guidance, no secrets |
| ACCOUNT_STATUS_SECURITY | Approved affected account security notice; not confidential moderation evidence |

Use trusted APP_ORIGIN, dedicated frontend token-fragment landing route, no-referrer/no analytics, safe plain-text and escaped HTML. File 9: store challenge digest only; for durable outbox raw token/link payload is encrypted with separate managed key and current purpose/event binding. Worker verifies challenge still current/unexpired before decrypt/send; wipe ciphertext after accepted delivery or supersession/expiry. Password never sent. No token/link/plaintext body in log/inbox diagnostics. Prevent arbitrary recipients, mail header injection or untrusted URLs.

SMTP accepted does not guarantee delivered to inbox. Store safe acceptance/attempt reference, retry temporary failure with bounded backoff; ambiguous success may resend same still-current link, never duplicate activation. Permanent failure visible to operations, provide rate-limited resend/recovery without revealing account existence; no automatic suspension on bounce. In-app order/message notifications default, no mass email or automatic external student-contact mail. Local test inbox allowed for unit/integration, actual approved email delivery must pass for complete integration.

## 6. Supabase Storage: authenticated uploads and protected images

Object URLs in a private bucket are still not access control by themselves: the backend uses its service-role key to mediate every read. Require validated server upload, private bucket policy and protected backend delivery. No arbitrary upload URL, object path, public bucket policy or client storage secret.

### 6.1 Upload and validation

Use File 8 routes: POST /listings/:id/images (owner K,R; multipart image and expectedVersion), DELETE /listings/:id/images/:imagePublicIdEncoded (owner R), PUT /listings/:id/image-order (owner K,R; exact permutation), PUT /me/avatar (self K; image), DELETE /me/avatar (self). Validate current listing owner and modifiable state/revision; cannot alter reserved/sold listing images affecting history. Draft may have zero images, submission 1–5.

Default 5 MB/image, one file/request, JPEG/PNG/WebP, max 4096px each and 16 megapixels decoded. Bound streaming/decoder memory/time, check actual content/decode, safely re-encode approved raster to WebP, strip EXIF/GPS. Reject malformed/truncated/unsupported animation, SVG/HTML/executable content, huge decoded image and arbitrary remote fetching. Never trust MIME/filename alone.

Use the official `@supabase/supabase-js` Storage client with the project URL and backend-only service-role key. Upload to the private `product-images` bucket under a server-generated `users/<actorId>/<objectId>` path with `upsert: false` and contentType `image/webp`. Fixed transforms are not performed by the provider; the stored validated WebP bytes are streamed through the backend proxy. Illustrative upload for validated bounded bytes:

```js
await supabase.storage.from('product-images').upload(objectPath, validatedWebpBytes, {
  contentType: 'image/webp',
  upsert: false,
});
```

Handle timeout/error/response. Validate trusted result path/identifier, `id`, dimensions/format/size metadata and configured bucket. Associate only expected metadata; no client-provided URLs/paths/credentials. Never store temporary signed URLs.

### 6.2 Durable upload operation and cleanup

```mermaid
sequenceDiagram
    actor S as Seller
    participant API as Media/listing service
    participant D as MongoDB
    participant C as Supabase Storage
    S->>API: Image + idempotency key and version
    API->>API: Validate/decode/re-encode WebP
    API->>D: Store scoped upload operation
    API->>C: Upload private object (upsert false)
    C-->>API: Trusted metadata or uncertain result
    API->>D: Guard ownership/state/version and attach
    alt Valid association
        D-->>API: Commit
        API-->>S: Protected image DTO
    else Conflict or failed association
        API->>D: Durable cleanup/reconciliation
        API-->>S: Safe error/processing
    end
```

- Persist operationId/publicId path, actor/target, expected version, request file digest and leased state before provider call. Same key/content retrieves result, changed digest/path conflicts. Do not reuse an object path for a different asset. Avatar replacement creates a new asset and uses current profile/avatar CAS guard so racing replacement cannot overwrite newer state. No external provider calls in retryable MongoDB transaction.
- On timeout/crash after successful provider upload, preserve the operation. Inspect trusted object metadata by exact expected path from backend account and confirm matching reference/type/operation correlation. Bounded retry; ambiguous results remain pending/review or safe error rather than blindly creating another image. Use the same logical operation for recovery, cleanup orphan after confirmed failure. No original bytes persisted in DB/outbox.
- On trusted upload completion, transaction rechecks ownership, version/state, image count, approval/material revision; attach metadata and store idempotent result/outbox. If reserved/removed concurrently, do not attach; schedule eligible orphan cleanup. Remove/reorder under same guarded listing state; keep moderation review rules.
- Asset deletion after commit via cleanup worker: check current listing/avatar, retained itemSnapshot, reports/evidence and in-flight upload references before physical delete. Never delete arbitrary supplied paths or old assets required for order history. Use immutable non-reused paths (never attach previously removed path via client), consistent listing/snapshot mutation guards and cleanup fence. Retry idempotently and record safe operational errors; verify trusted absence before considering ambiguous delete resolved. Preserve uncertain assets until reconciliation.

### 6.3 Private media routes and rendering

The implemented model is **backend-authenticated proxy**: the backend downloads the private object using the Supabase Storage SDK and streams constrained actual image bytes to the authorized viewer. Binary GET routes exist only under protected `/api/v1/media/...`; errors are safe JSON (all prefixed /api/v1).

| Route | Object authorization |
| --- | --- |
| GET /media/listings/:listingId/images/:imagePublicIdEncoded?size=thumbnail or display | Verified active student with visible listing, owner or authorized safe linked context; scoped authorized admin review. Exact current image reference only. |
| GET /media/orders/:orderId/image?size=thumbnail or display | Actual order party or legitimate admin review; retained snapshot asset only |
| GET /media/users/:userId/avatar?size=thumbnail or display | Self, authorized visible seller/participant context or scoped admin review; exact permitted avatar |
| GET /admin/reports/:reportId/media/:imagePublicIdEncoded | Authorized admin report evidence, exact retained reference only |

Use bounded validated decoding of the stored object path/identifier as File 8; never raw arbitrary storage path. Allowlist only thumbnail/display size selection derived from trusted metadata. Recheck account/session/current resource visibility for every request; no public caching, safe no-store, nosniff, correct content type and bounded streamed image response. No user-controlled URL/redirect, no signed provider URL or provider response exposed. Timeout/abort on failure/client close. Restrict admin access by report/order/listing review context.

Serialize File 8 secureUrl, thumbnailUrl, avatarUrl as protected own API route URLs and include deliveryMode AUTHENTICATED_PROXY as needed. Shared frontend ProtectedImage fetches validated own API URL with Bearer header, creates object URL, displays loader/placeholder/error, aborts on unmount/auth change and revokes stale Blob URLs. No raw access JWT in image query or forwarded to external hosts; don't use plain img src for auth-header-only endpoint. Clear private image state on logout/restriction, handle private availability changes.

No provider signed-URL optimization is implemented. If a future approved delivery optimization is required, evaluate it only after private-delivery and entitlement review. Never downgrade to a public bucket or public object URL to fix broken photos.

## 7. Consent-based WhatsApp and email contact

No WhatsApp Business API, bot, automatic messaging, contact scraping or bulk email transfer. Student chooses an external client action.

1. Seller enables channels independently in own profile (default false). Validate normalized international phone number; do not guess country or accept raw arbitrary link. Email uses verified college address only when explicitly enabled (alternate contact requires separately approved verification).
2. Buyer requests File 8 GET /listings/:id/contact. Revalidate eligible actor/context, not own listing, current seller permission, and visibility or authorized linked order. Only opted-in fields; never return phone/email in search results or generic profiles.
3. WhatsApp: build `https://wa.me/<international-number-digits>` from validated phone without leading plus/punctuation. Optional prefilled generic text safely URL-encoded, visible to user, no sensitive order/JWT/payment/private info. Do not assume recipient account exists or message delivered.
4. Email: `mailto:<verified-email>` with optional safe encoded subject; no arbitrary recipients, injected headers or sensitive prefill. Open user mail client, do not send through server.
5. Clearly indicate external navigation, safe noopener/noreferrer as appropriate, copy consented contact if app unavailable or return to chat. Consent changes affect future retrieval, not already disclosed data; explain this in settings. Contact clicks do not change reservation, order/payment, message history or prove agreement. Use app order workflow to record actual transaction decisions.

## 8. Operational configuration and failure states

Example backend placeholders (reconcile File 14, no secrets committed):

```dotenv
APP_ORIGIN=
API_ORIGIN=
SOCKET_PATH=/socket.io
SOCKET_ALLOWED_ORIGINS=
SOCKET_MAX_EVENT_BYTES=16384
SUPABASE_URL=
SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=
MEDIA_DELIVERY_MODE=AUTHENTICATED_PROXY
MEDIA_MAX_IMAGE_BYTES=5242880
MEDIA_MAX_DECODED_PIXELS=16000000
SMTP_HOST=
SMTP_PORT=
SMTP_USER=
SMTP_PASSWORD=
SMTP_FROM=
AUTH_OUTBOX_ENCRYPTION_KEY=
OUTBOX_POLL_MS=5000
```

Validate config/startup feature readiness and approved origins, separate test credentials/data, TLS and provider timeout/rate bounds. Email secret, encryption key and Supabase Storage service-role key backend-only; no Vite vars, raw URLs/tokens in logs or exported Postman credentials. No fake SMTP delivery, public media, anonymous socket or live Razorpay fallback.

- Socket unavailable: REST history/send/read and notification/order refresh remain usable; disconnected state and bounded retry.
- Email unavailable: durable challenge queue, generic pending/resend, no skipped verification. If timeout/uncertainty, recover current token safely; approved provider required for complete E2E.
- Supabase Storage unavailable: preserve draft/old images, idempotent retry, no publication with required missing asset. Reconcile stale upload/delete/cleanup jobs.
- Contact app/client unavailable: display copy or in-app chat; no order/financial effect.
- Payment update unavailable: REST current order status, server reconciliation remains File 10; **TEST MODE ONLY**. No socket event can assert actual payment or payout.

Monitor redacted outbox lag/dead letters, email acceptance/failure, media upload/orphan/cleanup and authorization errors, socket auth/reconnect/gap failures and retry conflicts. Use correlation IDs, alert operations, recover stale leases, bound provider retries/backoff. No chat bodies, credentials, verification links or signed media URLs in telemetry.

## 9. Integrated acceptance criteria

Run real MongoDB transaction tests with buyer, seller, unrelated verified student, restricted/unverified user and authorized admin. Test clients exercise actual REST, socket, approved Supabase Storage environment and approved email/inbox test configuration. Mocked integration alone cannot prove full functionality.

| ID | Required passing scenario |
| --- | --- |
| INT-01 | Untrusted origin/invalid JWT/guessed room denied, active session and ownership enforced. |
| INT-02 | Persistent chat with same retry ID from REST/socket results in one Message; changed content conflicts. |
| INT-03 | Concurrent send/rollback/out-of-order worker emits produce contiguous committed sequence; UI dedupes and sorts. |
| INT-04 | Lost ack, retry, disconnect and process restart recover message; no fake saved/delivered state. |
| INT-05 | Join/history race and reconnect after missed events recover every authorized message through sequence and page-based history catch-up. |
| INT-06 | Read cursor cannot regress across tabs; count incoming visible messages only; redacted messages and private unread state respected. |
| INT-07 | Logout, password reset, suspension, access expiry disconnect or block existing sockets and outbound events. |
| INT-08 | Outbox crash/retry creates notification once per dedupe key; intended recipient and authoritative order/listing refetch. |
| INT-09 | Actual test email verification/reset, resend, expiry and temporary failure; encrypted payload, no plaintext token/log leak or bypass. |
| INT-10 | Valid upload/preview/reorder/removal/avatar replacement; guarded revision and retained snapshot availability. |
| INT-11 | Forged MIME, SVG, oversized/huge image, unauthorized ID/URL and racing listing reservation rejected safely. |
| INT-12 | Provider upload response loss, duplicate request and worker restart recover one attachment and eligible cleanup; no arbitrary deletion. |
| INT-13 | Direct anonymous object access denied; wrong user/order unauthorized; authorized backend media proxy works; logout clears client objects. |
| INT-14 | Consent opt-in/out enforced for valid WhatsApp/email links, explicit user-open and no automatic send/order/payment side effect. |
| INT-15 | Socket/provider outages and dead-letter recovery produce error/retry feedback, durable state and no fake successful response. |
| INT-16 | Verified test payment updates only after committed File 10 state; repeated/forged client socket signals cannot confirm order or imply live settlement. |

**Completion condition:** integrated frontend/backend demonstrates persisted chat, durable notifications, protected actual Supabase Storage assets, approved email delivery and consented external contact. Report any missing provider credentials, entitlement or pending tests as blockers, not substitute non-persistent chat, mock public assets or bypassed verification.

## 10. Official technical references

- [Socket.IO — Delivery Guarantees](https://socket.io/docs/v4/delivery-guarantees/)
- [Socket.IO — Middlewares](https://socket.io/docs/v4/middlewares/)
- [Socket.IO — Rooms](https://socket.io/docs/v4/rooms/)
- [Socket.IO — Connection State Recovery](https://socket.io/docs/v4/connection-state-recovery/)
- [Socket.IO — Adapter](https://socket.io/docs/v4/adapter/)
- [Socket.IO — Server Options](https://socket.io/docs/v4/server-options/)
- [Supabase Storage — Buckets and Access Control](https://supabase.com/docs/guides/storage/buckets/fundamentals)
- [Supabase Storage — JavaScript Upload](https://supabase.com/docs/reference/javascript/storage-from-upload)
- [Supabase Storage — JavaScript Download](https://supabase.com/docs/reference/javascript/storage-from-download)
- [Supabase Storage — JavaScript Remove](https://supabase.com/docs/reference/javascript/storage-from-remove)
- [Nodemailer — SMTP Transport](https://nodemailer.com/smtp)
- [WhatsApp — Click to Chat](https://faq.whatsapp.com/5913398998672934/)
