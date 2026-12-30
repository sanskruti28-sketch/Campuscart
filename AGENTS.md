# CAMPUS CART — Master Agent Instructions

## Mission
Build a complete, responsive, college-exclusive second-hand marketplace for Thakur College of Engineering and Technology (TCET). Deliver a working end-to-end application, not a static UI prototype.

## Read first
Read all project documents under `docs/` before substantial implementation. Start with `docs/product/PROJECT_OVERVIEW.md`, `docs/product/PRODUCT_REQUIREMENTS.md`, `docs/architecture/SYSTEM_ARCHITECTURE.md` and `docs/product/UI_UX_SPECIFICATION.md`, then consult the remaining specifications as relevant. Treat approved requirements and decisions as authoritative. If documents conflict or an important requirement is unclear, report the issue and ask rather than silently inventing a decision.

## Approved decisions
- College: TCET; allowed email domain: `tcetmumbai.in`, configurable through `COLLEGE_EMAIL_DOMAINS`.
- Roles: `student` and `admin` only. A student can both buy and sell. Never create buyer/seller account roles.
- Stack: React + Vite + Tailwind; Node.js + Express; MongoDB Atlas + Mongoose; JWT + bcrypt; Supabase Storage; Razorpay; Socket.IO; Postman; Git/GitHub.
- Architecture: modular monolith, not microservices.
- Razorpay **TEST MODE ONLY**. Never enable live keys/payments or production deployment without explicit user approval.
- Support online test checkout and direct offline buyer-seller payments. Offline payments are not processed by the platform and remain unverified until seller confirmation.

## Engineering requirements
1. Inspect the repository before changing it; preserve existing working code.
2. Implement incrementally and keep code modular, readable and maintainable.
3. Keep business logic in backend services; keep controllers thin.
4. Validate all input on the server. Frontend checks never replace backend authorization.
5. Enforce authentication, role authorization and resource ownership on every protected operation.
6. Never trust client-supplied role, owner, price, payment state or order-completion claims.
7. Store money as integer paise and calculate payable amounts on the backend.
8. Verify Razorpay checkout signatures server-side and webhook signatures against the raw body. Process webhook events idempotently.
9. Prevent concurrent purchases of one listing through atomic conditional updates/reservation logic and database transactions where supported.
10. Validate order/payment state transitions server-side. Do not allow arbitrary client updates.
11. Keep secrets in environment variables; commit only placeholder values in `.env.example`.
12. Never expose password hashes, tokens, secrets or sensitive payment data in API responses or logs.
13. Validate file type and size before Supabase Storage upload to the private `product-images` bucket; store URL, path and asset identifiers.
14. Add loading, empty, success and error states; make the interface responsive and accessible.
15. Add tests for business rules, permissions, payment handling and important edge cases.
16. Do not claim tests passed unless actually run. Update documentation when approved decisions or interfaces change.

## Mandatory business safeguards
- Normalize email and enforce the configured TCET domain. Require verification for student-only actions.
- Provision admins securely; never offer admin selection in public registration.
- Students edit/delete only their own listings and access only conversations/orders in which they participate.
- Reject self-purchases. Sold, removed, rejected or reserved listings cannot be purchased.
- Public profile APIs expose only deliberately public fields.
- Offline payment is marked unverified until seller confirmation; this is not independent platform verification.
- Standard Razorpay merchant checkout does not automatically split seller settlements. Any future live marketplace payouts require a separately approved, compliant settlement arrangement (such as Razorpay Route, subject to eligibility).

## Working method and completion
Follow `docs/operations/IMPLEMENTATION_ROADMAP.md`. Before implementing a feature, review its requirements, workflow, data model, API and UI specification. Keep frontend/API contracts aligned. Run relevant tests and builds. At completion report files changed, features completed, commands/tests run, actual outcomes, known limitations and next steps.

A feature is done only when its end-to-end flow works, server-side rules are enforced, expected UI states exist, relevant tests pass, responsive behaviour is checked where applicable, and documentation is current.
