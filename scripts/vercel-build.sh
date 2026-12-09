#!/usr/bin/env bash
# Vercel runs this instead of `npm run build` (package.json "vercel-build").
#
# When the deployment has a database, it first applies pending migrations and
# makes sure the product row exists. Both are safe to repeat: applied
# migrations are skipped, and the seed never touches an existing product's
# stock. A deployment without DATABASE_URL (the Shopify-mode site) builds
# exactly as before.
set -euo pipefail

if [ -n "${DATABASE_URL:-}" ]; then
  # Migrations prefer the direct connection when Neon provides one.
  DATABASE_URL="${DATABASE_URL_UNPOOLED:-$DATABASE_URL}" npm run db:migrate
  npm run db:seed
else
  echo "Ingen DATABASE_URL — hoppar över migreringar."
fi

npm run build
