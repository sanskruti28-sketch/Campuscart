# CAMPUS CART — UI/UX Specification

**Document:** 05 of 15  
**Status:** Implementation baseline  
**Project:** CAMPUS CART — TCET student-exclusive second-hand marketplace  
**Frontend:** React, Vite, Tailwind CSS

## 1. Purpose

This document defines the user interface structure, visual behavior, responsive requirements, accessibility expectations and interaction states for CAMPUS CART.

The application is a college-exclusive marketplace where verified TCET students can buy and sell second-hand products using one student account. Admins use a separate role and admin interface.

The UI must support the complete application workflow: authentication, marketplace discovery, listing management, moderation visibility, wishlist, reservations, orders, test payments, offline payment tracking, messaging, notifications, reports and administration. It must not be implemented as a static prototype.

## 2. UX principles

1. **Trust first:** Make the TCET student-only nature clear. Display verification and listing status accurately.
2. **Simple discovery:** Make search, category filters, sorting and listing details easy to use.
3. **Clear transaction state:** Show whether an item is available, reserved, sold, pending moderation or unavailable.
4. **Buyer/seller flexibility:** A student can switch between buying and selling tasks without changing account roles.
5. **Safe actions:** Confirm destructive or irreversible actions and explain why an action is unavailable.
6. **Responsive by default:** Core flows must work on mobile, tablet and desktop.
7. **Accessible interaction:** Support keyboard navigation, visible focus, readable contrast and semantic controls.
8. **Honest payment messaging:** Clearly identify online checkout as Razorpay Test Mode during the initial release. Never imply a live charge or production payout.

## 3. User roles and navigation

Only two account roles exist:

- **Student:** Can browse, wishlist, message, reserve, buy, create and manage their own listings, and manage their buyer/seller activity.
- **Admin:** Can access moderation, user management, reports and analytics according to server-enforced permissions.

A student is not permanently classified as a buyer or seller. Navigation should expose both sets of capabilities.

### 3.1 Student navigation

Recommended desktop navigation:

- Logo / Home
- Marketplace
- Categories
- Sell an Item
- Wishlist
- Messages
- Notifications
- Profile menu / Dashboard

Recommended mobile navigation:

- Home
- Explore
- Sell
- Messages
- Profile

Secondary destinations such as Wishlist, Orders, My Listings and Settings can live in the profile/dashboard area. Use clear notification badges where counts are available.

### 3.2 Admin navigation

- Admin Overview
- Listing Moderation
- User Management
- Reports
- Analytics
- Admin Activity / Audit History
- Profile / Sign Out

Admin navigation must not be shown as an authorization mechanism. Every admin page and API operation must independently verify the admin role.

## 4. Information architecture and page inventory

| Area | Page / view | Main purpose |
|---|---|---|
| Public | Landing page | Explain campus-only marketplace and provide sign-up/login actions |
| Authentication | Register | Create student account using eligible college email |
| Authentication | Verify email | Complete email verification and show resend state |
| Authentication | Login | Authenticate an existing student or admin |
| Marketplace | Browse listings | Search, filter, sort and paginate available listings |
| Marketplace | Listing details | Show images, item information, seller details and available actions |
| Student | Create listing | Submit item details and images |
| Student | Edit listing | Update an owned listing subject to its state and moderation rules |
| Student | My Listings | Review listing status and manage owned items |
| Student | Wishlist | View and remove saved listings |
| Student | Buyer Orders | Track reservations, payment and order progress |
| Student | Seller Orders | Track requests and sales involving the student's listings |
| Student | Reservation details | Review hold expiry and next steps |
| Student | Messages | View conversations and exchange messages |
| Student | Notifications | Review marketplace and account events |
| Student | Profile / Settings | Manage profile and account settings |
| Student | Report form | Report a listing or user with a reason |
| Admin | Overview | Review high-level marketplace metrics and pending work |
| Admin | Moderation queue | Review pending listings and take moderation actions |
| Admin | Listing review | Inspect listing details and approve/reject with reason |
| Admin | User management | View and manage student account status |
| Admin | Reports | Review and resolve user/listing reports |
| Admin | Analytics | View operational marketplace metrics |

## 5. Global layout and visual system

### 5.1 Layout

- Use a consistent page shell with a header, main content area and optional footer.
- Keep primary navigation consistent across authenticated pages.
- Use a centered content container with responsive maximum width and comfortable side padding.
- Use a clear page title and optional short supporting description at the start of each major page.
- Keep primary actions visually prominent and secondary actions less prominent.
- Use cards for listings and compact panels for dashboard summaries.
- Avoid excessive nested cards, decorative gradients or dense dashboard layouts.

### 5.2 Design tokens

Define reusable Tailwind theme tokens rather than scattering arbitrary values throughout components.

| Token group | Guidance |
|---|---|
| Primary | Main brand/action color; use consistently for primary buttons and links |
| Secondary | Supporting action and neutral emphasis |
| Success | Verified, completed or approved states |
| Warning | Pending, expiring or attention-required states |
| Danger | Rejected, failed, destructive or blocked states |
| Surface | Page background, card background and elevated surfaces |
| Text | Primary, secondary, muted and inverse text colors |
| Border | Subtle separators, input outlines and card borders |
| Radius | Consistent small, medium and large corner radii |
| Spacing | Consistent scale for gaps, padding and section separation |
| Typography | Clear hierarchy for page titles, section headings, body, labels and helper text |

Do not communicate status using color alone. Pair status colors with text and, where useful, icons.

### 5.3 Typography

- Use a readable sans-serif font stack.
- Maintain a clear hierarchy between page title, section title, card title, body and helper text.
- Keep body text comfortable to read on mobile.
- Avoid long all-caps labels.
- Use consistent number and currency formatting, with INR (₹) for listing prices.

### 5.4 Reusable components

Build reusable components for:

- Header, footer, navigation and mobile navigation
- Buttons, icon buttons and links
- Text inputs, password inputs, text areas, selects and checkboxes
- Form field labels, helper text and validation messages
- Listing card, image gallery and price display
- Status badge and verification indicator
- Modal/dialog, confirmation dialog and drawer
- Tabs, pagination and filter controls
- Empty state, error state, skeleton loader and toast/alert
- Avatar, user summary and conversation preview
- Dashboard metric card and data table
- File/image uploader
- Date/time display and countdown/expiry indicator

Components must accept data and callbacks through explicit props and avoid embedding domain-specific API calls internally.

## 6. Page specifications

### 6.1 Landing page

**Purpose:** Explain the marketplace and direct users to registration or login.

Required content:

- CAMPUS CART branding.
- Clear message that the marketplace is for TCET students.
- Short explanation of buying and selling second-hand items.
- Primary action: Create Student Account.
- Secondary action: Log In.
- Brief feature highlights: verified student community, browse and list items, communicate with students.
- Basic footer with relevant project information and policies.

Do not imply that the platform guarantees item quality, seller conduct or payment settlement.

### 6.2 Registration

Fields:

- Full name.
- TCET college email.
- Password.
- Confirm password.
- Acceptance of applicable terms/privacy notice.

Behavior:

- Validate required fields and email format on the client for immediate feedback.
- Backend remains authoritative for allowed TCET email domains and uniqueness.
- Show password requirements before submission.
- Disable duplicate submission while the request is processing.
- Show a clear pending-verification confirmation after successful registration.
- Do not automatically grant marketplace access until email verification succeeds.

States: idle, invalid input, submitting, registration success, email already registered, server error and rate limited.

### 6.3 Email verification

- Explain that a verification link/code was sent to the registered college email.
- Provide a verify action when the token is supplied through the URL or form.
- Provide a rate-limited resend option.
- Show success, invalid/expired token and resend cooldown states.
- Do not expose token values in visible UI or logs.

### 6.4 Login

Fields:

- College email.
- Password.

Behavior:

- Show a generic authentication failure message that does not reveal whether an account exists.
- Provide password visibility toggle with an accessible label.
- Provide links to registration and any implemented password recovery flow.
- Redirect verified students to the student experience and admins to the admin experience.
- Reject unverified, disabled or otherwise ineligible accounts with a clear next step that does not reveal sensitive account information.

### 6.5 Marketplace browse

Main elements:

- Search input for title and relevant listing text.
- Category filter.
- Price range filter.
- Condition filter, if supported by the product requirements.
- Sort options such as newest, price low-to-high and price high-to-low.
- Listing grid.
- Pagination or an accessible load-more pattern.
- Active filter chips and a clear-all action.

Listing card should show:

- Primary image or placeholder.
- Listing title.
- Price in INR.
- Condition and category where available.
- Availability/moderation visibility state where relevant to the viewer.
- Seller display name or permitted seller summary.
- Wishlist toggle.

Only listings eligible for public marketplace visibility should appear to ordinary students. Do not expose pending/rejected listings to other students. The owner may see their own listing status in My Listings.

States:

- Initial loading skeleton.
- Results.
- No listings.
- No matching filters.
- Network/API error with retry.
- Pagination loading.
- Listing no longer available.

### 6.6 Listing details

Show:

- Image gallery with keyboard-accessible previous/next controls.
- Title, price, category and condition.
- Description.
- Availability state.
- Seller summary and permitted contact options.
- Created/updated information where useful.
- Report listing action.
- Wishlist action.
- Primary action to message seller or reserve/buy, according to the implemented transaction rules.

Rules:

- Hide purchase/reservation actions for the listing owner.
- Hide or disable actions for unavailable, sold, removed or otherwise ineligible listings.
- Never show private seller information unless the user is authorized to view it.
- Do not display an item as available based only on stale frontend state; revalidate on action.
- Provide a clear explanation when the item becomes unavailable.

### 6.7 Create listing

Suggested fields:

- Title.
- Category.
- Description.
- Price (INR).
- Condition.
- Images.
- Optional pickup/location notes if included in product requirements.

Behavior:

- Validate required fields and sensible maximum lengths.
- Validate price as a non-negative, supported numeric amount according to business rules.
- Show image previews, upload progress and per-image removal.
- Enforce allowed image types, count and size on both client and server.
- Warn before leaving with unsaved changes where practical.
- Explain that submitted listings may require admin moderation.
- On success, navigate to the listing detail or My Listings and show its actual moderation status.

### 6.8 Edit and delete listing

- Only the owner may edit or delete their listing, enforced by the backend.
- Prefill the edit form with current data.
- Clearly identify fields that changed and any moderation consequence.
- Confirm deletion with a dialog explaining the action.
- Do not permit deletion or mutation that would corrupt an active reservation/order. Show the allowed next step instead.
- Handle stale data and concurrent updates with a conflict message and refresh option.

### 6.9 My Listings

Display the student's own listings with:

- Image, title and price.
- Status: pending, approved/published, rejected, unavailable, reserved or sold as applicable.
- Rejection reason where provided.
- Edit action when allowed.
- Delete action when allowed.
- Link to relevant orders/reservations when the user is authorized.

Provide filters by status and useful empty states.

### 6.10 Wishlist

- Show saved listings in a responsive grid.
- Allow removal from wishlist.
- Show unavailable state when a saved item is no longer available.
- Do not promise that a wishlist item is reserved.
- If a listing is removed or hidden, show a safe unavailable message rather than leaking moderation-only information.

### 6.11 Buyer and seller dashboards

Use one student dashboard with clear buyer and seller sections or tabs.

Buyer section:

- Active reservations.
- Pending payments.
- Current orders.
- Completed/cancelled history.
- Relevant next actions.

Seller section:

- Listings requiring attention.
- Incoming reservation/order activity.
- Active and completed sales.
- Relevant buyer conversations.

Do not use separate account roles. A student may see both sections simultaneously.

### 6.12 Reservation and order views

Show:

- Listing summary.
- Buyer and seller summaries as authorized.
- Reservation/order reference.
- Current status and status history where available.
- Reservation expiry time and timezone-aware display.
- Payment method and payment state.
- Next required action.

For expiring reservations:

- Display a clear expiry indicator.
- Explain what happens when the reservation expires.
- Do not let the client decide whether the reservation is still valid.
- Refresh status from the server before enabling a sensitive next action.

### 6.13 Payment interface

The initial online payment interface must be explicitly labelled **Razorpay Test Mode**.

Before checkout:

- Show order/listing summary and amount.
- Identify the selected payment method.
- Explain that online checkout is a test transaction, not a live payment.
- Prevent duplicate submission while a payment request is being created.

During checkout:

- Open the provider checkout using backend-created test order data.
- Do not expose secret keys.
- Do not treat a client callback as final proof of payment.

After checkout:

- Show pending verification until the backend confirms the result.
- Show success only after backend verification/reconciliation.
- Show failed, cancelled and pending states distinctly.
- Provide a safe retry path only when the order/reservation remains eligible.
- Explain when a reservation has expired and payment cannot proceed.

Offline payment tracking:

- Clearly label the method as offline.
- Show the agreed status, such as awaiting in-person payment or marked paid, based on the implemented business rules.
- Do not imply that the platform has verified cash or direct bank transfer unless an authorized verification action has occurred.

Never show live payment activation, live credentials, production charges or automatic seller split payouts in the initial release.

### 6.14 Messaging

Layout:

- Conversation list with participant summary, latest message and unread indicator.
- Conversation view with message history.
- Message composer with send action.
- Loading and reconnect indicators.
- Empty state when there are no conversations.

Behavior:

- Only authenticated participants can open a conversation.
- Display sent/received messages consistently.
- Show sending, sent and failed states where supported.
- Persist messages through the backend before treating them as sent.
- Recover message history after reconnecting.
- Enforce message length and rate limits.
- Do not allow users to join arbitrary conversations by changing a client-side ID.

### 6.15 WhatsApp and email contact

- Show contact options only when allowed by the privacy and product rules.
- Make external contact explicit so students understand they are leaving CAMPUS CART.
- Use safe URL construction and do not expose private details to unauthorized users.
- Do not represent external messages as in-app messages or claim they are stored by CAMPUS CART.

### 6.16 Notifications

Notification list may include:

- Email verification/account events.
- Listing moderation outcomes.
- Reservation created or expiring.
- Payment/order status updates.
- New message alerts.
- Report or admin action updates where appropriate.

Each notification should have a concise title, message, timestamp and relevant destination. Provide unread/read state and a mark-as-read action. Notification delivery failure must not erase the underlying marketplace event. Notification records and outbox payloads carry a safe bounded `body` summary alongside title/target fields, exposed consistently by the REST inbox and socket event; private message bodies are never copied into notifications.

### 6.17 Profile and settings

Show editable profile fields permitted by the product requirements, account email and verification state, and account status where appropriate.

- Do not allow students to change their role.
- Do not expose admin-only information.
- Confirm sensitive account actions.
- Provide sign-out.
- Explain disabled/suspended account states and any available support route.

### 6.18 Admin dashboard

Show useful summary metrics, such as:

- Total student accounts.
- Pending listing reviews.
- Active listings.
- Open reports.
- Order/payment operational summaries where authorized.

Metrics must come from backend data and use clear time ranges. Avoid showing fabricated demo values in a production-connected interface.

### 6.19 Admin moderation

Moderation queue:

- Filter by pending status and relevant category/date.
- Show listing summary and submission time.
- Open a full review view.

Review view:

- Show listing details and images.
- Show seller identity information appropriate for admin use.
- Provide approve and reject actions.
- Require a rejection reason for rejection.
- Confirm the action before submitting if the action is consequential.
- Show success/failure based on the server response.
- Record moderator and timestamp in the backend audit trail.

### 6.20 Admin user management and reports

User management:

- Search and filter users.
- Show account status and verification status.
- Provide only explicitly authorized administrative actions.
- Confirm suspension/deactivation/reactivation actions and capture a reason where required.
- Do not provide UI controls for changing a student's role to admin unless a separately approved secure workflow exists.

Reports:

- Show report reason, target, submitter summary, status and date.
- Allow authorized admins to review and resolve reports.
- Capture resolution notes/action.
- Preserve an audit trail.

## 7. Forms and validation behavior

- Every input must have a persistent visible label.
- Use inline validation near the affected field.
- Explain how to correct invalid input.
- Preserve safe form values after recoverable server errors.
- Do not clear a form because a network request failed.
- Disable submit buttons only while a request is in progress or when required fields are invalid according to the form's validation model.
- Prevent double submissions.
- Server validation messages must be mapped to relevant fields where possible.
- Avoid displaying raw stack traces, database errors or provider error payloads.

## 8. Responsive behavior

Support at minimum:

- Small mobile: 320–375 px.
- Standard mobile: 390–430 px.
- Tablet: approximately 768 px.
- Desktop: 1024 px and above.

Requirements:

- No unintended horizontal page overflow.
- Listing grids adapt from one column on narrow screens to multiple columns at larger widths.
- Filters become a compact drawer or expandable panel on mobile.
- Forms use full available width on mobile and a readable constrained width on desktop.
- Tables become responsive cards or horizontally scrollable regions with clear labels where appropriate.
- Dialogs fit within the viewport and remain usable with the on-screen keyboard.
- Mobile navigation must not cover essential content or actions.
- Touch targets should be comfortably sized, with approximately 44 × 44 CSS pixels as a target.
- Images preserve aspect ratio and do not cause layout shifts.

## 9. Accessibility requirements

Target WCAG 2.1 AA practices:

- Use semantic headings, landmarks, buttons, links, labels and form controls.
- Ensure all functions are keyboard operable.
- Provide visible focus indicators.
- Maintain sufficient text and control contrast.
- Provide meaningful alt text for listing images; decorative images use empty alt text.
- Do not rely only on color for status or validation.
- Associate field errors and helper text with their controls.
- Announce important asynchronous status updates accessibly.
- Manage focus when dialogs open and close.
- Support reduced-motion preferences.
- Provide accessible names for icon-only controls.
- Ensure menus, dialogs, tabs and galleries support keyboard interaction.

## 10. Loading, empty, error and success states

Every data-driven page must define the following:

| State | Expected UI |
|---|---|
| Loading | Skeleton or progress indicator that preserves page layout |
| Empty | Short explanation and a relevant next action |
| No search results | Explain that no listings match and offer clear filters |
| Error | Human-readable message and retry where safe |
| Success | Confirmation tied to the completed server action |
| Unauthorized | Redirect or show an access-denied state without exposing protected data |
| Stale/conflict | Explain that data changed and offer refresh |
| Offline/disconnected | Indicate connection issue and avoid falsely confirming actions |

Use toast messages for brief confirmations, but keep important transaction status visible on the relevant page.

## 11. Content and status language

Use consistent wording across the application.

Suggested statuses:

| Domain | Status wording |
|---|---|
| Email | Verification required / Verified |
| Listing | Pending review / Published / Rejected / Unavailable / Reserved / Sold |
| Reservation | Active / Expired / Cancelled / Converted to order |
| Order | Pending / Confirmed / Completed / Cancelled |
| Online payment | Pending verification / Successful (test) / Failed / Cancelled |
| Offline payment | Awaiting offline payment / Marked paid / Disputed, if supported |
| Report | Open / Under review / Resolved / Dismissed |

Use precise wording. Do not display “Paid” solely because the browser returned a successful checkout callback. Do not display “Verified” before backend email-token verification.

## 12. Frontend implementation guidance

Suggested feature-oriented structure:

```text
client/src/
  app/
  components/
    common/
    layout/
    forms/
    feedback/
  features/
    auth/
    marketplace/
    listings/
    wishlist/
    orders/
    reservations/
    messaging/
    notifications/
    dashboard/
    admin/
  services/
    apiClient.js
    socketClient.js
  hooks/
  utils/
  styles/
```

Implementation rules:

- Keep page components focused on composition and UI state.
- Put API calls in feature service modules or a shared API layer.
- Reuse form and feedback components.
- Keep server state distinct from temporary UI state.
- Do not hardcode marketplace data as the production data source.
- Do not use local-only state as the authority for payment, order, reservation, listing moderation or account status.
- Use route guards for navigation experience, with server-side authorization as the security boundary.
- Include responsive and accessible behavior in reusable components rather than patching each page independently.

## 13. UI acceptance criteria

- [ ] Landing page clearly communicates TCET student exclusivity.
- [ ] Registration, verification and login flows provide all required loading, success and error states.
- [ ] Unverified or disabled accounts cannot access protected student functionality.
- [ ] Student navigation exposes both buying and selling features.
- [ ] Marketplace supports search, filters, sorting and pagination/load more.
- [ ] Listing cards and detail pages show accurate server-provided availability.
- [ ] Listing creation and editing support validated image uploads and moderation status.
- [ ] Only owners can manage their listings, and backend authorization is enforced.
- [ ] Wishlist accurately handles unavailable listings.
- [ ] Buyer and seller dashboards are available to the same student role.
- [ ] Reservation and order pages show authoritative status and expiry information.
- [ ] Online payment is clearly labelled Razorpay Test Mode and does not claim success before backend verification.
- [ ] Offline payment is represented separately from online test payment.
- [ ] Messaging is participant-restricted, persisted and recoverable after reconnect.
- [ ] Notifications and external contact options are clearly distinguished.
- [ ] Admin pages are visible only to admins and protected by backend authorization.
- [ ] Moderation actions capture required reasons and are reflected in listing visibility.
- [ ] All data-driven pages have loading, empty, error and success states.
- [ ] Layouts work at 320 px, 375 px, tablet and desktop widths without unintended overflow.
- [ ] Keyboard navigation, focus, labels, contrast and accessible status announcements are implemented.
- [ ] Automated component and end-to-end tests cover the critical user journeys.

### 13.1 Closed local build implementation notes

- Listing detail and editor views show the latest moderation summary plus a paginated **Moderation history** region backed by `GET /me/listings/:id/reviews` for owners and `GET /admin/listings/:id/reviews` for admins.
- Admin list views expose server-supported filters with Apply/Clear controls: users (`q`, `status`), reports (`status`, `targetType`), orders (`status`, `paymentMethod`, `paymentStatus`) and test payment events (`state`, `eventType`). The dashboard also exposes UTC date-range selection.
- Admin reports display reporter name, description, resolution code/notes/timestamps and restricted evidence images served through `/admin/reports/:id/media/:ref`; student/report-owner views omit evidence and admin-only fields.
- Owned listing cards and listing detail expose reservation/completed order links when those references exist, and dashboards show active buying/selling orders plus status counts.
- Marketplace active-filter chips support per-chip removal and Clear all; distinct empty states cover no listings, no matching filters and empty wishlists.

## 14. Related documentation

- `PROJECT_OVERVIEW.md` — project purpose and technology stack.
- `PRODUCT_REQUIREMENTS.md` — functional and non-functional requirements.
- `SYSTEM_ARCHITECTURE.md` — application and module architecture.
- `USER_WORKFLOWS.md` — end-to-end user journeys.
- `DATABASE_DESIGN.md` — data model and indexes.
- `API_SPECIFICATION.md` — REST contracts.
- `AUTHENTICATION_AND_SECURITY.md` — identity and security requirements.
- `PAYMENT_INTEGRATION.md` — Razorpay Test Mode payment behavior.
- `REALTIME_AND_EXTERNAL_INTEGRATIONS.md` — messaging and provider integrations.
- `ADMIN_AND_MODERATION.md` — admin operations and moderation rules.
- `TESTING_AND_QUALITY_ASSURANCE.md` — test strategy.
- `DEPLOYMENT_AND_ENVIRONMENT.md` — deployment configuration.
- `IMPLEMENTATION_ROADMAP.md` — implementation sequence.
