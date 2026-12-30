#!/usr/bin/env bash
# StockPilot — clean setup script.
# Usage:
#   ./setup.sh                 rebuild containers and start (preserves data)
#   WIPE_DATA=1 ./setup.sh     delete database + backup volumes first

set -euo pipefail

cd "$(dirname "$0")"

if [ ! -f .env ]; then
    echo "No .env file found. Copying from .env.example..."
    cp .env.example .env
    echo ""
    echo "IMPORTANT: Edit .env and set strong, unique values for:"
    echo "  DB_PASS, MYSQL_PASSWORD, MYSQL_ROOT_PASSWORD, JWT_SECRET,"
    echo "  BACKUP_KEY_B64, ADMIN_PASSWORD, ALLOWED_ORIGINS"
    echo "Then run this script again."
    exit 1
fi

if [ "${WIPE_DATA:-0}" = "1" ]; then
    echo "WARNING: this will permanently delete all database and backup volumes."
    read -r -p "Type DESTROY to continue: " answer
    if [ "$answer" != "DESTROY" ]; then
        echo "Aborted."
        exit 1
    fi
    docker compose down --rmi local --volumes --remove-orphans 2>/dev/null || true
else
    echo "Stopping and removing old containers + local images (data volumes preserved)..."
    docker compose down --rmi local --remove-orphans 2>/dev/null || true
fi

echo "Building images..."
docker compose build --no-cache

echo "Starting services..."
docker compose up -d

echo ""
echo "Waiting for services to become healthy..."
for _ in $(seq 1 30); do
    if docker compose ps --status running --format '{{.Service}} {{.Health}}' | grep -q '^frontend healthy$' &&
       docker compose ps --status running --format '{{.Service}} {{.Health}}' | grep -q '^backend healthy$'; then
        break
    fi
    sleep 2
done

echo ""
echo "StockPilot is running."
echo "  App: http://localhost:3000"
echo "  Log in with the admin username/password configured in .env."
