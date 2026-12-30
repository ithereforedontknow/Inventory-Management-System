# StockPilot — Inventory Management System

A full-stack inventory management application built with React, Node.js/Express, and MySQL, containerized with Docker Compose.

## Tech Stack

- **Frontend**: React 18, Vite, Tailwind CSS, DaisyUI, Recharts, Lucide Icons
- **Backend**: Node.js 22, Express, MySQL2, Zod, JWT (HttpOnly cookie sessions)
- **Database**: MySQL 8.0
- **Infrastructure**: Docker & Docker Compose, Nginx

## Features

- **Dashboard** — total items, low-stock alerts, purchase/sale totals, monthly chart, recent activity
- **Inventory** — CRUD for inventory items with search, status filters, pagination, and soft deletion
- **Transactions** — purchased/sold/adjustment records with supplier details, invoice numbers, and date filters
- **Reports** — trend charts, top-selling items, stock distribution, low-stock reorder report with safe printing
- **Access control** — `viewer` (read-only), `manager` (inventory/transaction writes), `admin` (users, backups, system)
- **Audit log** — transactional audit history for mutations, logins, exports, and backups
- **Encrypted backups** — admin-only AES-256-GCM encrypted database snapshots with persistent storage

## Quick Start

### Prerequisites

- Docker and Docker Compose

### Configure

```bash
cp .env.example .env
```

Generate unique secrets (example commands):

```bash
# JWT_SECRET: at least 32 bytes
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"

# BACKUP_KEY_B64: exactly 32 random bytes, base64 encoded
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"

# Database passwords and ADMIN_PASSWORD (at least 12 chars, non-default)
node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"
```

Fill every value in `.env`. Set `ALLOWED_ORIGINS` to the exact origin(s) where the app is served (for local use: `http://localhost:3000,http://127.0.0.1:3000`). Set `COOKIE_SECURE=true` when serving over HTTPS.

Never commit `.env`; only `.env.example` belongs in version control.

### Run

```bash
docker compose up --build
```

- App: <http://localhost:3000>
- API: same origin under `/api`
- Log in with the `admin` credentials configured in `.env`.

The backend runs idempotent schema migrations on startup and creates the initial admin account only when the `users` table is empty.

### Stop

```bash
docker compose down
```

To remove the database and backup volumes:

```bash
docker compose down -v
```

`setup.sh` rebuilds and restarts without deleting volumes by default. Use `WIPE_DATA=1 ./setup.sh` only when you intentionally want to destroy and recreate data; it requires typing `DESTROY`.

## Environment Variables

| Variable | Required | Purpose |
|----------|----------|---------|
| `NODE_ENV` | No | Defaults to `production` in Compose |
| `COOKIE_SECURE` | No | `true` in HTTPS deployments; `false` only for local HTTP |
| `PORT` | No | Backend port (Compose fixes it at `3001`) |
| `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASS` | Yes | Backend database connection |
| `DB_SSL` | No | Use TLS for MySQL connections (default `true`) |
| `DB_SSL_VERIFY` | No | Verify MySQL server certificate (default `false` for the self-signed Compose cert) |
| `MYSQL_DATABASE`, `MYSQL_USER`, `MYSQL_PASSWORD`, `MYSQL_ROOT_PASSWORD` | Yes | MySQL container initialization |
| `JWT_SECRET` | Yes | At least 32 bytes; used to sign session JWTs |
| `JWT_EXPIRY_HOURS` | No | Session lifetime in hours (default `8`) |
| `BACKUP_KEY_B64` | Yes | 32 random bytes, base64-encoded, for backup encryption |
| `ADMIN_PASSWORD` | Yes | Initial admin password; must be non-default and at least 12 characters |
| `ALLOWED_ORIGINS` | Yes | Comma-separated exact frontend origins allowed for CORS/CSRF checks |

## API Overview

All endpoints are under `/api`. Authentication uses an `HttpOnly`, `SameSite=Strict` session cookie.

| Method | Endpoint | Access |
|--------|----------|--------|
| POST | `/api/auth/login` | Public |
| POST | `/api/auth/logout` | Public |
| GET | `/api/auth/me` | Authenticated |
| POST | `/api/auth/change-password` | Authenticated |
| GET | `/api/inventory` | All roles (`?search=`, `?status=`, `?page=`, `?limit=`) |
| POST/PUT/DELETE | `/api/inventory` | Manager+ (`DELETE` soft-deletes) |
| GET | `/api/transactions` | All roles |
| POST/PUT/DELETE | `/api/transactions` | Manager+ |
| GET | `/api/dashboard` | All roles |
| GET | `/api/export/inventory`, `/api/export/transactions` | All roles |
| GET | `/api/audit-log` | Manager+ |
| GET/POST/DELETE | `/api/backup` | Admin |
| GET/POST/PATCH | `/api/users` | Admin |
| GET | `/api/system-info` | Admin |
| GET | `/api/health` | Health probe |

## Security Notes

- Startup fails closed if required secrets are missing, weak, or default.
- Sessions are stored in `HttpOnly`, `SameSite=Strict` cookies; role, active status, and token version are checked against the database on every request.
- Inventory items are soft-deleted so transaction history is preserved.
- Application changes and their audit records commit in the same database transaction.
- CSV exports neutralize spreadsheet formula injection.
- The report print flow HTML-escapes dynamic values and the frontend enforces a Content Security Policy.

For production, terminate TLS at a reverse proxy/load balancer, enable `COOKIE_SECURE=true` and HSTS, rotate secrets, and back up both MySQL and the encrypted backup volume securely.

## Project Structure

```
.
├── backend/
│   ├── Dockerfile
│   ├── sql/init.sql              # Reference schema
│   └── src/
│       ├── config.js             # Fail-closed configuration validation
│       ├── validation.js         # Zod request schemas
│       ├── db/
│       │   ├── pool.js
│       │   ├── migrate.js        # Idempotent schema migrations + stock view
│       │   └── seed.js
│       ├── Middleware/           # JWT cookie auth + RBAC
│       ├── helpers/              # Transactional audit logging
│       └── routes/
├── frontend/
│   ├── Dockerfile
│   ├── nginx.conf                # SPA + /api proxy + security headers
│   └── src/
└── docker-compose.yml
```

## Development

Run the backend locally with Node 22 and a reachable MySQL instance:

```bash
cd backend
npm install
npm run dev
```

Run the frontend Vite dev server against the Compose backend:

```bash
cd frontend
npm install
npm run dev
```

Backend validation tests:

```bash
cd backend
npm test
```
