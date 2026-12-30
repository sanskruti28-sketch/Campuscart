# CAMPUS CART — Project Overview

## Product
CAMPUS CART is a private, college-exclusive marketplace for buying and selling pre-owned items within Thakur College of Engineering and Technology (TCET). It provides a trusted campus community alternative to general classifieds platforms.

## Problem and objectives
Students currently rely on informal class groups, messaging apps or public marketplaces to sell and find used books, electronics, accessories and other permitted goods. Discovery, availability, seller trust and order tracking can be difficult. CAMPUS CART aims to:
- Restrict student participation to verified college email accounts.
- Make listing, discovering and comparing second-hand items straightforward.
- Let every student account act as both buyer and seller.
- Provide clear item condition, availability and order states.
- Enable in-app messaging and consent-based direct contact.
- Provide moderation and reporting tools.
- Demonstrate a complete, secure and testable MERN application.

## Roles
- **Guest:** Browse active listings and details; register/login to use student features.
- **Student:** Verified student who can create/manage listings, buy, wishlist, message, manage orders and profile.
- **Admin:** Securely provisioned administrator who manages users, categories, listings and reports. Admin is never selected during public signup.

## Scope
Included: college email registration/verification, authentication and recovery; public marketplace, search, filters and sorting; listing CRUD and image uploads; wishlist; buyer/seller orders and reservations; in-app messaging; consent-based WhatsApp/email contact; Razorpay Test Mode; offline payment tracking; admin moderation; reports and notifications.

Not in initial scope: multi-college marketplace, live/production payments, automatic seller payouts/split settlements, shipping/courier integration, escrow, native mobile apps and microservices.

## Technology
- Frontend: React, Vite, Tailwind CSS.
- Backend: Node.js, Express.
- Database: MongoDB Atlas, Mongoose.
- Authentication: JWT, bcrypt.
- Images: Supabase Storage private bucket `product-images`, delivered through protected backend media routes.
- Payments: Razorpay Test Mode only.
- Realtime: Socket.IO; REST remains the reliable baseline.
- Testing/version control: Postman, Git and GitHub.

## Product principles
College-only access; privacy by default; transparent item condition, price and availability; simple mobile-responsive UX; server-authoritative business rules; clear distinction between test payments and offline payments; secure defaults; no production or live-payment activation without explicit approval.

## Terminology
- **Listing:** Item advertised by a student.
- **Buyer/seller:** Student acting in that capacity; not separate account roles.
- **Reservation:** Temporary hold on a listing during order/payment completion.
- **Order status:** Fulfilment lifecycle.
- **Payment status:** State of the payment attempt/verification.
- **Test Mode:** Razorpay simulated environment using test credentials and test payment methods.

## Success criteria
A verified student can create a listing; another verified student can discover it, communicate with the seller, create an order, complete a test or offline payment flow and track handover. Unauthorized actions are rejected, and admins can moderate listings and reports.
