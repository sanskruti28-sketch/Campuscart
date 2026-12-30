# Product Requirements — CAMPUS CART

## 1. Purpose

CAMPUS CART is a college-exclusive marketplace for students of Thakur College of Engineering and Technology (TCET) to discover, list, buy, and sell pre-owned items within their college community. The product should make reuse convenient while establishing trust through verified student accounts, listing moderation, clear order states, and safe communication.

## 2. Users and permissions

### Student
Every verified student account can both buy and sell. There are no separate buyer and seller account types. Students can:
- Browse public listings and search, filter, sort, and paginate results.
- Create, edit, deactivate, and manage their own listings.
- Add and remove wishlist items.
- Place orders, select an available payment method, and view order history.
- Communicate with the other party through supported in-app or consent-based contact options.
- Report listings or users and manage their profile.

### Admin
Admins moderate the platform and manage operational settings. Admin accounts must be provisioned securely; public registration must never allow a user to choose or self-assign the admin role.

### Authorization rules
- A student may edit or delete only their own listings.
- A student may not purchase their own listing.
- Students may access only conversations and orders in which they are participants.
- Admin-only operations must be protected by server-side role checks.
- Hiding controls in the frontend is not a substitute for backend authorization.

## 3. Functional requirements

### 3.1 Registration and account access
- Register using a valid TCET email address.
- Validate the email domain against a configurable allowlist.
- Verify the email before granting marketplace access.
- Support secure login, logout, and authenticated session handling using JWT.
- Hash passwords with bcrypt; never store or return plaintext passwords.
- Provide appropriate validation, duplicate-account handling, and useful error messages.
- Admin provisioning is a controlled administrative process, not a public signup option.

### 3.2 Marketplace discovery
- Display active, approved listings to authenticated students.
- Support keyword search across relevant listing fields.
- Filter by category, condition, and price range; keep filter values configurable where practical.
- Sort by newest and price (ascending/descending).
- Support pagination or an equivalent bounded-results strategy.
- Listing cards and detail pages should show accurate price, condition, images, description, seller display information, and availability state.
- Do not expose private seller information without consent.

### 3.3 Listing management
- Create listings with title, description, category, price, condition, and one or more images.
- Validate required fields, lengths, allowed values, image types, and upload limits on the server.
- Store images through Supabase Storage in the private `product-images` bucket; persist only the required protected media URLs/paths and stable asset metadata.
- Support editing, deactivation, and deletion by the owner, subject to order-state restrictions.
- New or edited listings may require moderation before appearing publicly.
- A listing must not be purchasable when inactive, rejected, reserved, sold, or otherwise unavailable.
- Prevent owners from buying their own listings.

### 3.4 Wishlist
- Allow students to add and remove listings from a personal wishlist.
- Prevent duplicate wishlist entries.
- Display current listing availability; unavailable listings must not appear purchasable.

### 3.5 Orders
- Create an order only after the server confirms that the listing is eligible and available.
- Reserve the listing atomically to prevent simultaneous buyers from purchasing the same item.
- Store buyer, seller, listing, agreed amount, payment method, payment status, and order status as appropriate.
- Keep `paymentStatus` and `orderStatus` as separate state dimensions.
- Provide order views for both buyer and seller.
- Enforce valid state transitions on the backend and retain an auditable order history.
- Expire abandoned online-payment reservations according to a configurable timeout and release the listing safely.

### 3.6 Payments
- Support Razorpay in TEST MODE only for the initial implementation.
- Use backend-created payment orders and verify checkout signatures on the server.
- Verify webhook signatures using the raw request body; process events idempotently.
- Handle success, failure, cancellation, duplicate events, delayed events, and abandoned checkout.
- Store monetary values as integer paise and calculate payable amounts on the backend.
- Never trust client-submitted totals or payment-success claims.
- An offline/direct payment option may let buyer and seller arrange payment themselves. The platform does not process or verify that payment; it remains unverified until the seller confirms receipt.
- Do not enable live payments, add live credentials, or initiate real seller payouts without explicit owner approval.

### 3.7 Communication
- Support in-app messaging between the buyer and seller where enabled.
- Use Socket.IO for real-time message delivery and relevant live updates.
- WhatsApp/email contact details may be shown only when the account owner has explicitly consented to sharing them.
- Enforce conversation membership on every read, send, and socket subscription.
- Provide a way to report abusive messages or users.

### 3.8 Notifications
- Notify users about relevant events such as order creation, payment updates, listing moderation, and messages.
- Persist notifications where needed so users can view them after reconnecting.
- Avoid leaking private order or conversation data in notification payloads.

### 3.9 Student dashboard
Provide a consolidated view of:
- The student's listings and their moderation/availability states.
- Buying and selling orders.
- Wishlist.
- Messages and notifications.
- Basic account/profile settings.

### 3.10 Admin dashboard and moderation
Admins need tools to:
- Review, approve, reject, or remove listings.
- Review user/listing reports and take appropriate action.
- Suspend or reactivate accounts where policy permits.
- View basic marketplace activity and operational summaries.
- Record moderation decisions and reasons.
- Access administrative actions through protected endpoints and auditable logs.

## 4. Non-functional requirements

### Security and privacy
- Validate and sanitize all untrusted input.
- Apply authentication, authorization, rate limiting, and secure error handling.
- Protect secrets through environment variables; never commit credentials.
- Avoid returning password hashes, tokens, private contact details, or unnecessary personal data.
- Use HTTPS in deployed environments.
- Apply safe upload validation and restrict file size/type.
- Prevent common web vulnerabilities, including injection, broken access control, and unsafe cross-origin access.

### Reliability and data integrity
- Use database constraints/atomic operations where needed to protect inventory and order consistency.
- Make payment/webhook processing idempotent.
- Handle network failures and partial operations without falsely marking an order paid or sold.
- Log meaningful server errors without logging secrets or sensitive payloads.

### Usability and accessibility
- Provide responsive layouts for mobile and desktop.
- Include loading, empty, validation, success, and error states.
- Use clear labels and consistent navigation.
- Ensure key actions are keyboard accessible and controls have accessible names.

### Maintainability
- Use a modular monolith with clear frontend/backend boundaries.
- Keep business rules in backend services rather than UI components or route handlers.
- Use consistent naming, reusable components, and documented API contracts.
- Add tests for critical business rules and security boundaries.

## 5. Out of scope for the initial release
- Live Razorpay transactions or live seller payouts.
- Automatic split settlement between buyers and individual sellers.
- Public, non-TCET marketplace access.
- Native mobile applications.
- Microservices architecture.
- Unapproved production deployment or use of real customer payment credentials.

## 6. Acceptance criteria

The initial release is acceptable only when:
1. A student cannot access the marketplace without completing the configured TCET email verification flow.
2. Public signup cannot create an admin account.
3. Students can create, manage, browse, search, and filter listings subject to moderation rules.
4. A student cannot modify another student's listing or purchase their own listing.
5. Concurrent purchase attempts cannot both reserve or sell the same listing.
6. Buyer and seller can see accurate order states, and payment state is not conflated with order state.
7. Razorpay TEST MODE checkout and server-side signature/webhook verification work for the supported test scenarios.
8. Offline payment is clearly identified as arranged outside the platform and is not falsely represented as verified.
9. Private messages, orders, and contact details are accessible only to authorized users.
10. Admin moderation and reporting actions are protected and auditable.
11. Critical flows have automated tests, and the agent reports actual test results rather than claiming unrun tests passed.
12. No live payment, seller payout, or production deployment is activated without explicit approval.

## 7. Configuration

The implementation must make the following configurable through validated environment/configuration values:
- Allowed student email domain(s).
- Listing categories and condition values.
- Image size/type limits.
- Reservation expiry duration.
- Razorpay test credentials and webhook secret.
- Frontend/backend origins and CORS allowlist.
- Admin provisioning mechanism and operational settings.

Document all required variables in the environment setup guide. Do not include real secrets in documentation or source control.
