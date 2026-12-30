# CAMPUS CART — Implementation Roadmap

**Documentation file:** 15 / 15  
**Audience:** The single AI implementation agent responsible for the complete application  
**Delivery goal:** A working, secure, tested and reproducibly deployable TCET-exclusive second-hand marketplace, using the approved MERN modular monolith. Online payments remain **Razorpay TEST MODE ONLY**.

This file turns the other fourteen documents into an execution plan. It does not replace their requirements, API contracts, state machines, screens or acceptance criteria. Complete functional implementation and actual testing are required; a polished UI prototype, hardcoded dashboard, fake chat, mocked payment success or partial backend is not a finished deliverable.

## 1. Read the handoff and prepare the repository

Before modifying source code, read all fifteen files, in order, and inspect the existing repository, its instructions, package manifests, Git state, configuration examples and existing tests. Preserve useful work and do not overwrite student-owned changes. The first five files must be present in the implementation handoff, even if they were not available in the workspace used to author this roadmap.

| File | Primary reference for implementation |
| --- | --- |
| 1 — AGENTS.md | Agent rules, working conventions and coding expectations |
| 2 — PROJECT_OVERVIEW.md | Product purpose, scope and actors |
| 3 — PRODUCT_REQUIREMENTS.md | Functional and nonfunctional requirements |
| 4 — SYSTEM_ARCHITECTURE.md | Domain boundaries, dependencies and repository structure |
| 5 — UI_UX_SPECIFICATION.md | Screens, navigation, layouts, components and UX states |
| 6 — USER_WORKFLOWS.md | End-to-end journeys, state transitions and user outcomes |
| 7 — DATABASE_DESIGN.md | Collections, relations, indexes, invariants, transactions |
| 8 — API_SPECIFICATION.md | REST/socket contracts, schemas, errors, authorization |
| 9 — AUTHENTICATION_AND_SECURITY.md | Identity, session security, privacy and permissions |
| 10 — PAYMENT_INTEGRATION.md | Test checkout, offline acknowledgment, reconciliation |
| 11 — REALTIME_AND_EXTERNAL_INTEGRATIONS.md | Messaging, notifications, media, email, contact links |
| 12 — ADMIN_AND_MODERATION.md | Admin authority, reports, moderation, audit, analytics |
| 13 — TESTING_AND_QUALITY_ASSURANCE.md | Test layers, acceptance traceability, release evidence |
| 14 — DEPLOYMENT_AND_ENVIRONMENT.md | Runtime, config, CI/CD, staging, rollout and operations |
| 15 — IMPLEMENTATION_ROADMAP.md | Build order, milestone gates and final checklist |

Use the precise later domain-specific specification for a refinement to a general requirement (e.g., refresh rotation in File 9, payment reconciliation in File 10, private media in File 11, moderation escalation in File 12). If two binding requirements genuinely conflict, record the discrepancy, propose a safe resolution and obtain clarification before shipping the affected behavior. Never weaken access, transactional integrity, privacy or test-only payment restrictions simply to make an earlier mockup or test pass. Keep API contracts, database constraints, UI, fixtures and Postman requests aligned with the resolved behavior.

### 1.1 One-agent execution loop

For each milestone:

1. Identify the relevant requirements, screens, acceptance IDs and prerequisites. Inspect existing implementation before creating new modules.
2. Implement the smallest end-to-end working slice: persistence and domain rules, guarded service/API, frontend states and accessibility, jobs/integration adapters as required.
3. Add meaningful positive, negative, authorization, failure and race tests at the appropriate layer. Run them against the actual implementation and a transaction-capable test database where necessary.
4. Run adjacent regression checks, inspect the UI with representative viewport and data states, and fix failures. Update the trace manifest and Postman requests along with code.
5. Record actual commands, commit, environment, results and blockers. Commit a coherent change to the authorized repository following AGENTS.md. Advance only if the milestone gate holds; never mark an unexecuted test passed.

Use one consistent set of domain models and services. Do not build separate apps or handoffs for buyer, seller or admin agents. Student is a single role with both buying and selling capabilities; admin is the other role. Frontend guards improve UX, but backend authorization is authoritative.

### 1.2 Inputs and approvals to establish early

These are external dependencies, not facts the implementation agent may invent. Request confirmation only where the handoff or repository does not supply it. Missing provider credentials must not stop unrelated work.

| Dependency | Proposed safe approach until confirmed | Required before |
| --- | --- | --- |
| TCET exact student email domain(s), eligibility/verification policy, campus handoff and support contact | Synthetic allowlist and synthetic students only in isolated local/CI/closed staging; no guessed TCET address | Campus rollout |
| College catalog, prohibited listings, moderation rules, Terms/privacy/retention and deactivation policy | Implement configurable categories, moderation and policy boundaries described in Files 3/7/12; secure defaults and reviewable fixtures | Campus rollout |
| Approved initial admin identity, restricted provisioning, enforced admin access/MFA policy | CLI-only provisioning for authorized closed test admins; no default password, registration role switch or public seed | Campus rollout |
| Isolated MongoDB Atlas deployment and scoped credentials; backup entitlement and capacity | Disposable real replica set for automated tests | Actual Atlas deployment and restore qualification |
| Razorpay Test Mode account, keys, webhook secret, account identifier and test amount/order limits | Strict TEST-only configuration; deterministic isolated fake adapter for automated fault tests, clearly identified as such; disable unconfigured actual checkout with honest error state | Actual test checkout and webhook qualification |
| Supabase Storage project with private `product-images` bucket and backend-only service-role key | Controlled integration fixture in CI; never substitute public images or skip media authorization | Actual provider qualification |
| Approved email sender, SMTP delivery/inbox and trusted HTTPS origin | Test inbox for local; no verification bypass or developer OTP returned to frontend | Actual email qualification |
| GitHub repository access, hosting provider/region/domain, environment secret management, monitoring, recovery capacity and rollout approval | Implement deployable same-origin configuration proposed in File 14 and test locally | Staging/pilot release |

Never request secrets be committed to source control, pasted into public tickets, embedded in frontend bundles or included in evidence. Obtain them through approved protected configuration. No live Razorpay credentials, real-money checkout, automatic live activation, marketplace split settlement, refund or seller payout implementation. Any future live settlement requires a separately approved arrangement and updated requirements.

## 2. Dependency-ordered build plan

Milestones are sequential checkpoints for one implementation agent, not separate teams or fixed-duration sprints. Iterate within a milestone; a provider or policy blocker can be tracked while implementing independent work. Do not bypass an unfinished prerequisite on a live code path.

```mermaid
flowchart TD
    A[M0 — Handoff and foundation] --> B[M1 — Identity and security]
    A --> C[M2 — Catalog and media foundation]
    B --> C
    C --> D[M3 — Listings and moderation]
    D --> E[M4 — Discovery, wishlist and contact]
    D --> F[M5 — Orders and exclusive reservation]
    E --> F
    F --> G[M6 — Offline fulfillment and test payment]
    E --> H[M7 — Realtime messaging and notifications]
    G --> H
    G --> I[M8 — Dashboards, full admin and analytics]
    H --> I
    I --> J[M9 — System verification]
    J --> K[M10 — Staging, provider qualification and release]
    K --> L{All gates passed and rollout approved?}
    L -->|Yes| M[Approved test-only campus release and handoff]
    L -->|No| N[Fix failure or document blocker; remain closed test]
    N --> J
```

Testing and security checks start at M0 and continue at every checkpoint; M9 is final integrated verification, not the first testing phase. Minimal admin review, email, outbox and protected media capabilities must exist when earlier slices require them; M7/M8 finish their remaining workflows, not postpone essential rules.

| Milestone | Deliverable at the gate | Primary reference |
| --- | --- | --- |
| M0 | Reproducible repo, build, real DB/test harness, safe config | Files 1–4, 7–9, 13–14 |
| M1 | Verified student and protected admin access end-to-end | Files 5–9, 11–12 |
| M2 | Idempotent taxonomy, authorized media lifecycle | Files 7–9, 11 |
| M3 | Complete listing lifecycle with revision-safe admin moderation | Files 5–9, 12 |
| M4 | Real marketplace discovery, wishlist and consensual contact | Files 5–9, 11 |
| M5 | Exclusive, durable reservations and order status | Files 6–10 |
| M6 | Offline handoff and safe Razorpay test integration | Files 6–10, 12 |
| M7 | Persistent Socket.IO messaging, notifications and recovery | Files 6–9, 11–12 |
| M8 | Complete role-appropriate dashboards, reports, moderation and metrics | Files 5–9, 12 |
| M9 | All functional, data, security and UX checks executed | Files 6–13 |
| M10 | Qualified real test providers, operational readiness and approved release | Files 13–14 |

### M0 — Handoff, repository and foundations

**Build**

- Review current code and map product features and File 6–14 acceptance IDs to modules, routes, UI views and proposed tests. Identify missing handoff documents or configuration and record blockers.
- Establish the approved React/Vite/Tailwind and Node/Express/Mongoose project structure (modular monolith, single repository). Pin compatible maintained runtime/dependencies and commit lockfile. Configure environment validation, secrets placeholders, test-only payment startup checks, lint/build/safe logging, request IDs, centralized validated errors and health/readiness.
- Create shared frontend primitives, responsive shell/navigation and routing according to File 5, reusable loading/error/empty/retry and accessible form components. Avoid placeholder links/actions that imply completed business operations.
- Implement DB connection, versioned migrations/bootstrap, test replica set, index verification, synthetic fixture factories and test clock. Start with approved model contracts; add module-specific indexes before enabling its writes. Establish durable inbox/outbox and worker/lease primitives before dependent integrations.
- Set up GitHub CI, unit/component, real API/DB integration, E2E harness, seed/reset safety, Postman API collection with placeholder environment and acceptance manifest. Refer to File 13 for tool choices.
- Implement placeholder adapter interfaces for providers with explicit capability readiness. Only test harnesses may inject controlled fakes; no deployed mock-success switch.

**Gate:** A clean checkout installs, builds, runs local frontend/API plus transaction-capable DB, checks health and executes baseline tests. Invalid config, index/DB failure, destructive command protection and live payment rejection are tested. Record actual commands, no secrets. Keep unimplemented routes unavailable rather than falsely successful.

### M1 — Student identity and protected access

**Build**

- Register only allowed college email addresses; canonical uniqueness, verified eligibility, strict role enum and account states. Password/verification/reset policy, asynchronous bcrypt, verification links with password re-entry, generic unauthenticated errors, rate bounds and encrypted delivery outbox per Files 9/11.
- Login, refresh rotation with race/replay behavior, memory-only access JWT, secure refresh cookie, Origin/CSRF checks, current user/session/role authorization and immediate revocation. Implement account/profile settings (including contact opt-ins), recovery and logout. Provision admins via restricted command; apply approved deployment access gate.
- Connect actual registration, verification, login, reset, profile, protected student/admin routes and session restoration to API. Handle refresh rejection, expiration and suspension without leaking private content.
- Implement email challenge delivery path with durable retry; use synthetic inbox locally and qualify approved provider in M10.

**Gate:** Verified student can access the protected shell and logout/recover safely; pending/unapproved/suspended/student-to-admin attempts fail; concurrent refresh and stolen/revoked tokens tested. Start SEC-01–08, API-01, DB-01, E2E-01/10 and relevant INT-09 coverage. Admin access still closed test unless gate approved.

### M2 — Catalog and protected media

**Build**

- Implement category model, repeatable seed, enabled/category validation and authorized read/update behavior. Build listing/media model foundations, integer minor-unit money validation and attachment ownership/revision relationships per Files 7/8.
- Implement backend Supabase Storage upload/validation pipeline into the private `product-images` bucket, size/decode limits, WebP re-encoding, safe image metadata handling, durable upload attempt/retry and cleanup. Verify actor/asset links for every protected image download; no public bucket objects or direct provider URLs. Preserve order snapshots and audit/evidence retention.
- Connect listing image picker/preview/reorder/remove and avatar flow. Provide accessible errors and progress, revoke temporary client object URLs. No client-supplied arbitrary Supabase Storage object paths, IDs or deletion.
- Test real DB relationships, unauthorized media requests, invalid payloads and lost provider response. Use controlled external adapter only in test runner; qualify actual protected asset delivery at M10.

**Gate:** Catalog and attachment lifecycle persist, retry safely and deny foreign access. Categories seed once. Media privacy constraints are enforced on local integration paths; actual provider tests remain separately tracked until run.

### M3 — Listing creation and exact-revision moderation

**Build**

- Implement listing creation, draft save, submit, approval/rejection, resubmission, material edit, withdrawal/removal and appropriate immutable history. Validate ownership, state and exact content revision in service/database. Approved ACTIVE listings only are discoverable to eligible students; revision/edit and moderation race protections are mandatory.
- Build seller listing management: create/edit forms, previews, validation, lifecycle badges, rejection reason and resubmit, delete/withdraw according to domain retention rather than destructive removal of transaction evidence.
- Build the minimal admin review queue, guarded decisions/reasons, current revision and audit/outbox events. Admin functionality is required here even though remaining admin features are finalized in M8.
- Test approval of stale content, seller/edit conflicts, invalid publication, attempt to alter another student's listing, retained assets and audit consistency.

**Gate:** A verified student can publish only after a genuine admin approves the correct revision; hidden/unavailable content remains protected and history coherent. E2E-02 and relevant DB-02, API-02, ADM-02/03/14 tests execute.

### M4 — Marketplace, wishlist and consensual contact

**Build**

- Implement protected catalog query, listing detail, search, category/condition/price filters, deterministic sorting and page-number pagination with concrete metadata. Use approved query/index strategy and safe DTO projections; validate malformed filters, enforce visibility and exclude private data.
- Wire responsive marketplace/detail screens, pagination, sorting, filtering and availability/error states to actual API, with consistent route/query state and no hardcoded product data after initial test fixtures.
- Implement persistent private idempotent wishlist, unavailable-item redaction and remove. Enforce consent-based email/WhatsApp links with explicit user interaction and safe URL construction; never auto-send or expose hidden contact details.
- Add seller/profile display and buyer-facing affordances; an incomplete reservation/chat action must remain unavailable until its working milestone.

**Gate:** Multiple students see only eligible listings; actual filters/sort/page results match DB; wishlist survives reload, is private, handles withdrawal; opt-out is honored. Run E2E-03, relevant API-02/03, DB-03 and INT-14 regression tests.

### M5 — Exclusive reservation and order state

**Build**

- Implement reservation/order models, price/revision/currency snapshots, ownership, test or offline method, claim references, idempotency keys, legal transitions, atomic slot/claim updates and events. Prevent self-purchase, duplicate active claims and outdated offers. Preserve immutable history.
- Implement cancellation, expiration worker, explicit server time checks and reconciliation/review boundaries so a restart or delay cannot double-sell a listing. Integrate checkout-related guards from File 10 before exposing online initiation; never release a claim incorrectly during uncertain payment.
- Wire buyer reservation and seller/buyer order details with role-specific actions, server-based countdown, clear status, conflicts, stale refresh and processing state. Reservation/order readiness must come from API, not local storage.
- Add restricted order review/audit foundation and deterministic worker recovery tests. Ensure edit/withdraw/moderation/suspension interactions preserve the claim and correct historical facts.

**Gate:** Two independent real DB clients competing for one item yield exactly one claim; same idempotency key replays result and changed digest fails. Partial write rollback, cancellation/expiry race, worker crash/restart and stale UI all recover safely. E2E-04, DB-04–06, API-04 and relevant SEC-09 run against actual transaction-capable DB.

### M6 — Offline fulfillment and Razorpay test checkout

**Build**

- Implement OFFLINE acknowledgment and order/handoff lifecycle using distinct attributable buyer and seller confirmations. No Razorpay creation, fake paid status or platform custody of money. Both handoff confirmations and required payment facts gate sale completion.
- Implement ONLINE_TEST provider order/checkout, stored amount/order/account/currency mapping, signed server verification, authoritative captured-state confirmation, signed raw-body webhook intake, durable deduplication, retries and reconciliation. Strictly enforce test account and mode at config, adapter and UI boundaries independently of NODE_ENV.
- Implement delayed/failed/dismissed/cancelled checkout, retry eligibility, expiry close intent, uncertain/late capture review, unmatched provider events, duplicate/out-of-order delivery and safe claim isolation as File 10 specifies. No client status field, socket signal, or admin override may manufacture accepted payment.
- Connect Razorpay test checkout UI with unambiguous simulated-money labels; show processing until server confirms. Implement offline handoff controls and receipts/status without implying online transfer to seller. Reconcile on reload/network loss. Provide restricted admin exception actions and evidence required for this slice.

**Gate:** Offline flow never calls payment adapter and completes once; signed synthetic test fixtures exercise valid and invalid signatures, amount/currency/order mismatch, verified capture/duplicate/delayed events, cancellation/expiry and recovery. Actual Razorpay Test checkout and genuine signed webhook are separate mandatory qualification in M10 (execute earlier if approved credentials available). Mark qualification BLOCKED if unavailable, never passed based solely on fixtures. Map PAY-01–20, E2E-05–07, API-05/06, DB-06–09, SEC-12, ADM-10–12.

### M7 — Persistent chat, realtime recovery and notifications

**Build**

- Implement authorized REST conversation and message persistence, pair/message retry uniqueness, monotonic sequence and page-based history/recovery, unread/read state and redaction. Authenticate Socket.IO connection/join/every event, check membership/current session and disconnect on access expiry/revocation.
- Wire real-time UI with durable acknowledgments, idempotent retry, pending/error status, reconnect recovery through page-based history catch-up, deduplication, read cursors and inaccessible conversation removal. Re-fetch authoritative order/listing state on notification; never treat socket signals as payment proof.
- Complete notification store, read/unread controls, outbox worker retries/leases/deduplication and intended-recipient validation. Finish email failure/resend behavior and integration readiness. External WhatsApp/email link remains explicit and consent-based from M4.
- Test reconnect/join-history races, lost acknowledgments, duplicates, cross-room injection, multi-tab reads, worker restart, suspension/logout and media/message redaction.

**Gate:** Separate browser users exchange real persisted messages, disconnect/rejoin, recover missed messages and receive intended notifications exactly once at business-record level. E2E-08/11, API-07, DB-10, SEC-11 and INT-01–16 mapped; actual external provider qualifications still tracked independently.

### M8 — Full dashboards, reports, moderation and analytics

**Build**

- Complete student buyer/seller dashboards based on real role-relative records: listings, order/reservation status, payment method/state, actions, wishlist/notifications where specified. Same student account can perform both roles.
- Finish admin dashboard, category/user/listing management, suspension/restoration/session revocation, report submission/queue/claim/reassign/resolve/dismiss with protected evidence, guarded content redaction and transaction exception handling. Avoid arbitrary deletion, privilege escalation, forced paid status and hidden balance/payout assumptions.
- Implement audited reasoned decisions with version guards, safe side effects and deduplicated notifications. Admin projections and report evidence are purpose-limited; no general surveillance of private chats, secrets or credentials.
- Implement time-bounded, fixture-verifiable analytics from actual stored records. Separate simulated TEST payment totals from direct offline acknowledgments; distinguish status buckets and date boundaries, deduplicate and handle empty datasets. Do not display invented KPI values.
- Re-test all earlier student journeys following moderation, suspension, claim changes, message redaction and admin review.

**Gate:** Actual report and user moderation actions update authorized state and audit records correctly. All dashboard values are computed and tested against DB. Map ADM-01–15, E2E-09/12, API-08, DB-09/11 and applicable security tests. No student can act as an admin.

### M9 — Full-system verification and stabilization

**Build and test**

- Compare every required route, screen, UI state, action and data contract to Files 1–12. Finish any missing core behavior before release; remove dead controls, fake data, unreachable error states and development bypasses.
- Run clean install/build/lint, API and socket contract tests, actual DB/index/transaction tests, unit/component tests, full browser journeys, race/restart/security/projection scans, accessibility and supported device/browser checks in File 13. Update Postman collection for all endpoint groups, representative negatives and safe test-only credentials placeholders.
- Measure coverage, approved performance bounds and failure recovery; tune queries and UI based on measured results. Test health/readiness, worker lag and retry/dead-letter review. Fix P0/P1 and any other acceptance failure; record accepted non-core P2/P3 limitations transparently.
- Validate the acceptance manifest against all required IDs (Section 3). Run the complete regression suite for the actual candidate commit, not a previous snapshot.

**Gate:** All deterministic suites and UI/DB journeys pass on the candidate with real persistence/security. No hidden skips, missing module or mocked core feature. A pending real-provider qualification or operational approval remains BLOCKED. Local candidate ready for approved staging; not a claim of campus-ready deployment.

### M10 — Staging, actual provider qualification and release

**Build and qualify**

- Provision approved isolated staging per File 14: same-origin HTTPS/static SPA + long-running API/Socket.IO and workers, scoped Atlas roles/network, tested migrations/critical indexes, protected environment secrets and durable operation. Select hosting and monitoring only with relevant constraints confirmed.
- Deploy the same identified candidate build; verify startup, readiness, deep links, session cookies, Origin checks, socket upgrades/polling, raw request-body signatures, redacted logging and graceful restarts.
- Execute File 13 actual provider qualification: real Razorpay **TEST MODE ONLY** checkout success/failure and genuine signed webhook with durable verification/reconciliation; actual authenticated Supabase Storage private-bucket delivery, unauthorized denial and cleanup; actual approved verification/reset email delivery. Test offline path separately and prove no provider calls. No real payment instruments or live credentials.
- Run full authorized staging smoke/UAT, race/restart/integration error tests, backup restore and rollback rehearsal; record actual service health/load/recovery evidence and File 14 DEP-01 through DEP-12. Confirm approved college eligibility/policies, support process, admin access/MFA gate and rollout authorization.
- Obtain approval for campus pilot. Deploy with test payment restriction unchanged; monitor actual smoke, alerting, security, job lag, payment exceptions and rollback triggers. If external setup or approval is absent, remain closed local/staging test and report exactly what is blocked.

**Gate:** File 13 and File 14 release checks pass with evidence, approved admin and college policy, real provider qualification, measured recovery and authorized rollout. Production runtime optimizations do not change TEST payment mode.

## 3. Acceptance traceability and progress reporting

Use File 13's 99-ID manifest, extend it to all twelve deployment acceptance IDs in File 14 (**111 explicitly numbered cross-file acceptance criteria**, plus all File 13 QA gates and requirements from Files 1–5). Do not treat this count as the entire product scope. Trace screen and functional requirements without numbered IDs as well.

| Family | Required IDs | First implemented/tested | Final verification |
| --- | --- | --- | --- |
| Workflows | E2E-01–12 | M1–M8 | M9/M10 |
| Database | DB-01–12 | M0–M8 | M9/M10 |
| API | API-01–10 | M1–M8 | M9 |
| Security | SEC-01–14 | M0–M8 | M9/M10 |
| Payments | PAY-01–20 | M0, M5–M6, M8 | M9/M10 |
| Realtime/integrations | INT-01–16 | M1–M2, M4, M6–M7 | M9/M10 |
| Administration | ADM-01–15 | M1, M3, M5–M8 | M9/M10 |
| Deployment | DEP-01–12 | M0 onward | M10 |

IDs refer to exact acceptance rows in their source documents. Milestone references above indicate when to exercise related behavior, not a replacement of those rows or permission to mark partially covered tests passed.

Maintain this traceability as a machine-readable repository artifact (e.g., `tests/acceptance-manifest.json`, not a new documentation handoff file). Include requirement/source, implementation locations, test suite/case names, environment, tested commit, actual result and sanitized evidence link. For manual/provider checks include procedure, date and actual observed outcome. Use a simple status vocabulary:

- **NOT_STARTED** — no implementation yet.
- **IN_PROGRESS** — implementation or required verification incomplete.
- **PASS** — required behavior verified with actual evidence for the relevant commit/environment.
- **FAIL** — observed failure; record severity, reproduction and regression test.
- **BLOCKED** — dependency/approval/credential unavailable; record owner, exact missing input and remaining verification. Do not count as passed.

For each checkpoint, report completed slices, current Git revision, commands run with result counts, acceptance coverage by family, open defects/blockers, risks and next implementation step. Never claim external tests ran if they were simulated. A CI pass alone does not prove actual provider qualification. A green staging smoke does not replace concurrency/security tests. If code changes after qualification, reassess affected gates and rerun them.

## 4. Risks and implementation priorities

| Risk | Preventive work and test |
| --- | --- |
| Scope drifts into a demo or frontend-only build | Each milestone requires working persistence/API/UI and negative tests; all features traced to files |
| False success or accidental real-money payment | Strict test-only adapter/config, backend signature and capture verification, genuine test qualification; no settlement assumptions |
| Double sale or stuck reservation | Atomic claim and order writes, unique indexes, idempotency, expiry/reconciliation race and restart tests |
| Identity, session or role bypass | Enforce exact verified eligibility, current session/user checks, ownership and revocation at API/socket boundaries |
| Private images/messages/reports leak | Authorized media delivery, participant-scoped messaging and narrow projections/evidence checks |
| Moderation changes stale content or loses purchase history | Exact-revision guards, audit/outbox transactions, retained snapshots and safe order review |
| Missing credentials or policy approval | Track readiness separately from local correctness; isolate fixtures and report specific blockers |
| Database or worker failure leaves inconsistent state | Real replica-set tests, durable lease/retry, backup/restore/rollback, alerting and documented support |

Prioritize security and data integrity before polish; core functionality, access, workflow error states and responsive UX are all required. Do not remove a requested feature because it is difficult. If an accommodation is necessary, obtain agreement and record the consequence.

## 5. Definition of done — final handoff checklist

The application is complete only when all applicable requirements below pass. A handoff can transparently contain incomplete work, but must not be represented as the completed/approved application if a required gate fails or is blocked.

### Product and implementation

- [ ] React/Vite/Tailwind frontend and Node/Express/Mongoose backend actually function together; MongoDB persists data; no static/mocked success replacing required backend behavior.
- [ ] Verified TCET student registration/login/recovery, profile, buying and selling; only student/admin roles and proper server-side permissions.
- [ ] Listing create/edit/delete or compliant withdrawal, approvals/rejections, marketplace search/filter/sort/pagination, private image delivery, persistent wishlist.
- [ ] Exclusive orders/reservations, safe expiry/cancellation/reconciliation, separate online TEST/offline methods, valid completion and buyer/seller dashboards.
- [ ] Real Razorpay test checkout, backend verification, raw-signature webhook verification, durable idempotency and failure/cancellation handling; no live credentials/activation/automatic seller payouts.
- [ ] Persistent in-app realtime chat, reconnect and message delivery, notifications, consent-based WhatsApp/email contact.
- [ ] Admin user/listing/category/report/transaction moderation, reasons/audit, privacy-limited evidence and real analytics.
- [ ] Responsive, accessible views with loading/empty/error/processing states, working actions and safe stale-data/refetch handling.

### Quality and deployment

- [ ] All product requirements and 111 numbered File 6–12/14 criteria traced and passed; File 13 QA gates met; actual results tied to the release candidate.
- [ ] Real provider test qualification, DB transactions/indexes, security, browser E2E, concurrency, worker failure, performance and accessibility checks completed. P0/P1 showstoppers resolved; remaining non-core limitations explicitly accepted.
- [ ] Reproducible startup/build/test/deploy commands, pinned dependencies, validated configuration, migrations and indexes, synthetic seeds and safe admin provisioning documented in the implementation repository.
- [ ] Authorized staging and (when approved) campus environment use proper isolation, TLS, admin access policy, monitoring, backup/restore and rollback. Verify actual recovery targets and smoke tests, not just planned values.
- [ ] No secrets, live payment keys, real student personal data, unsafe cleanup or bypasses in source, tests, logs or handoff. Terms/college eligibility, moderation, access and rollout approvals received for campus release.

### Required implementation artifacts

Deliver the complete working source repository (frontend, backend and all module/worker code), lockfile, versioned DB migrations/index/bootstrap and safe fixtures, placeholder environment template, build and deployment configuration, CI workflows, actual Postman collection/environment placeholders, automated suites and acceptance manifest with sanitized results, operational instructions and current release/commit reference. Provide reproducible onboarding and operator commands in the repository. These are implementation outputs, not extra files in the fifteen-document specification handoff.

The final implementation report must state the tested commit, environment and deployment status; feature checklist; actual executed test counts and commands (including FAIL/BLOCKED); verified provider qualification and security/recovery status; known limitations; outstanding inputs and approval; and next steps if any gates remain. Do not invent coverage percentages, performance results, uptime, deployed URLs or account configurations.

## 6. After the initial release

Only after the test-only application is complete and approved, consider enhancements separately: UI refinements, measured scaling and search improvements, stronger moderation automation subject to policy, and operational tuning. Keep core state/authorization invariants unchanged.

Any plan to enable real online payments or seller settlements is a separate project phase requiring approved business/legal/provider configuration and an explicitly revised payment, security, reconciliation, dispute, accounting and release plan. Do not implement an automatic switch from TEST to LIVE or assume standard Razorpay checkout transfers funds to marketplace sellers.

---

**Completion instruction to the implementing agent:** Read and implement all fifteen handoff documents together. Build, execute tests, inspect the actual UI and API behavior, repair defects and deliver evidence. Stop short of unauthorized campus rollout or live payment activation. If blocked, clearly identify the missing input and do not misrepresent readiness.
