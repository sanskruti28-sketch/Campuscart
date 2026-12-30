# Campus Cart documentation

The original handoff documents are kept grouped by concern so the repository root
stays focused on runnable project files.

## Product

- [Project overview](product/PROJECT_OVERVIEW.md)
- [Product requirements](product/PRODUCT_REQUIREMENTS.md)
- [User workflows](product/USER_WORKFLOWS.md)
- [UI/UX specification](product/UI_UX_SPECIFICATION.md)

## Architecture

- [System architecture](architecture/SYSTEM_ARCHITECTURE.md)
- [Database design](architecture/DATABASE_DESIGN.md)
- [API specification](architecture/API_SPECIFICATION.md)
- [Authentication and security](architecture/AUTHENTICATION_AND_SECURITY.md)
- [Payment integration](architecture/PAYMENT_INTEGRATION.md)
- [Realtime and external integrations](architecture/REALTIME_AND_EXTERNAL_INTEGRATIONS.md)
- [Admin and moderation](architecture/ADMIN_AND_MODERATION.md)

## Operations and delivery

- [Implementation roadmap](operations/IMPLEMENTATION_ROADMAP.md)
- [Testing and quality assurance](operations/TESTING_AND_QUALITY_ASSURANCE.md)
- [Deployment and environment](operations/DEPLOYMENT_AND_ENVIRONMENT.md)

## Source layout

```text
client/src/
  lib/            API client, token/session handling, checkout helper
  pages/          React pages (account, marketplace, community, administration)
  main.jsx        application shell and routes
  style.css       Tailwind import and shared styles
server/src/
  modules/        auth, listings, orders, payments, messaging, admin
  lib/            email, durable outbox, pagination helpers
  app.js          Express application assembly
  config.js       validated environment configuration
  database.js     Mongoose connection, indexes and migrations
  server.js       HTTP/Socket.IO startup and background workers
scripts/          local database/environment setup and spec inventory
tests/            unit, integration, browser and acceptance inventory
postman/          generated collection and local environment, no secrets
```

## Verification inventory

`tests/acceptance-manifest.json` tracks the 111 acceptance criteria extracted
from these documents. Run `node scripts/acceptance.js` to verify that the
specifications and manifest still agree. It checks inventory coverage, not
completion status.
