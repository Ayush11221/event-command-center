# Kubernetes Deployment (`k8s/`)

Baseline manifests for deploying Event Command Center onto a Kubernetes cluster with container images published to `ghcr.io/ayush11221/event-command-center-*`.

## Pod & Security Architecture

- **`api` Pod (`api.yaml`):** Co-locates the Express API (`:3000`) and FastAPI Forecast sidecar (`127.0.0.1:8000`) inside the same pod network namespace, preserving loopback-only forecast communication (`ai-service/forecast-entry.py`) without plain-HTTP cluster hops.
- **`frontend` Pod (`frontend.yaml`):** Runs hardened Caddy (`:8443`, `readOnlyRootFilesystem: true`) serving static assets and proxying `/api/v1/*` and `/health/*` to `api:3000` while returning `404` on `/internal/*`.
- **Secrets:** Mounted read-only at `/run/secrets/*` via `*_FILE` environment variables (`backend/src/config/secrets.ts`). `secret.example.yaml` is intentionally excluded from `kustomization.yaml` so placeholder credentials cannot be applied by accident.
- **Database (`postgres.yaml`):** Optional in-cluster PostgreSQL `StatefulSet`. If using an external managed Postgres (such as Supabase), omit `postgres.yaml` and supply the external connection strings in `eoc-secrets`.

## Apply Order

1. Create real secrets from generated values (do not commit filled secret files):
   ```bash
   node scripts/demo-secrets.mjs
   kubectl apply -f k8s/namespace.yaml
   kubectl -n event-command-center create secret generic eoc-secrets \
     --from-file=database_url=.secrets/database_url \
     --from-file=migration_url=.secrets/migration_url \
     --from-file=db_password=.secrets/db_password \
     --from-file=jwt_secret=.secrets/jwt_secret \
     --from-file=contact_key=.secrets/contact_key \
     --from-file=otp_key=.secrets/otp_key \
     --from-file=forecast_key=.secrets/forecast_key \
     --from-file=smtp_url=.secrets/smtp_url \
     --from-file=metrics_token=.secrets/metrics_token
   ```
2. Edit `k8s/configmap.yaml` and `k8s/ingress.yaml` with your domain and TLS secret (`eoc-tls`), then apply base resources:
   ```bash
   kubectl apply -k k8s/
   ```
3. Run database schema migrations before/during rollout:
   ```bash
   kubectl apply -f k8s/migration-job.yaml
   kubectl -n event-command-center wait --for=condition=complete job/eoc-migrate --timeout=120s
   ```
