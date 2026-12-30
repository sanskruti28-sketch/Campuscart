# Campus Cart — Local Startup

Project root: `d:\Projects\OLX`  
Env file: `d:\Projects\OLX\server\.env` (template: `server/.env.example`)

## 1. Install (first time)
```powershell
cd d:\Projects\OLX
npm ci
```

## 2. Database
- **If using MongoDB Atlas** in `server/.env`: skip this step.
- **If using local loopback MongoDB** (`127.0.0.1:27018`), run in Terminal 1:
  ```powershell
  npm run db:local:up
  ```

## 3. Migrate (first time / after index changes)
```powershell
npm run db:migrate
```

## 4. Start app (API + Frontend)
```powershell
npm run dev
```
- Frontend (Vite): `http://127.0.0.1:5173`
- Backend (Express + Socket.IO): `http://127.0.0.1:4000`
- Readiness check: `http://127.0.0.1:4000/api/v1/health/ready`

## Optional — Run separately
```powershell
npm run dev -w server   # API only (server/src/server.js)
npm run dev -w client   # Vite only (client/)
```

## Optional — Create admin account
```powershell
$env:ADMIN_NAME="Admin"; $env:ADMIN_EMAIL="admin@tcetmumbai.in"; $env:ADMIN_INITIAL_PASSWORD="<strong-password>"; npm run admin:provision
```
