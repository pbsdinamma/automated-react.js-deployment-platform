# Automated React.js Deployment Platform

A full-stack Vercel-style deployment platform built as a Node.js + TypeScript monorepo. Users submit a GitHub repository URL, an ephemeral build container clones and compiles the React app, logs stream live via Kafka → ClickHouse → Socket.io, versioned artifacts upload to S3 under `__outputs/<slug>/<deploymentId>/`, and a reverse proxy serves the active release via `__outputs/<slug>/latest.json`.

## Architecture

```mermaid
flowchart LR
    UI["frontend (React + Vite + Tailwind)"] -->|POST /project, POST /deploy| API["api-server (Express + Socket.io :9000)"]
    UI <-->|Socket.io logs:deploymentId| API
    API -->|Prisma| PG[("PostgreSQL")]
    API -->|GET /logs/:deploymentId| CH[("ClickHouse (log_events)")]
    API -->|NODE_ENV=development: docker run<br/>NODE_ENV=production: ECS RunTask| BUILD["build-server (Docker / Fargate)"]
    BUILD -->|container-logs| KAFKA[("Kafka")]
    KAFKA -->|group: api-server-logs-consumer| API
    API -->|batch insert| CH
    BUILD -->|__outputs/slug/deploymentId/ & latest.json| S3[("AWS S3 / MinIO")]
    USER["Browser (slug.localhost:8000)"] --> PROXY["s3-reverse-proxy (:8000)"]
    PROXY -->|30s TTL cache: latest.json + SPA fallback| S3
```

## Monorepo Structure

```text
.
├── package.json                  # npm workspaces root & scripts
├── docker-compose.yml            # Kafka (KRaft), ClickHouse, Postgres (+ optional local-s3 MinIO profile)
├── .env.example                  # Compose defaults
├── docker/
│   ├── clickhouse/init.sql       # Creates log_events table
│   └── postgres/init.sql         # Enables pgcrypto extension
├── infra/
│   ├── ecr-commands.md           # ECR repo, login, build, push, register commands
│   ├── ecs-task-definition.json  # Fargate task definition for build-server
│   ├── iam-api-server-policy.json
│   └── iam-build-server-policy.json
├── build-server/                 # Dockerized builder (node:20 + git + script.js)
├── api-server/                   # Control-plane API, Socket.io, Kafka consumer (:9000)
├── s3-reverse-proxy/             # Subdomain reverse proxy with 30s latest.json cache (:8000)
└── frontend/                     # React + Vite + Tailwind scaffold (ready for Stitch MCP UI)
```

> **Note on `PROJECT_ID` vs. subdomain**: `api-server` stores a UUID primary key for `Project.id` in PostgreSQL, and passes `project.slug` as the `PROJECT_ID` environment variable to `build-server`. That keeps S3 paths consistent across both services: `build-server` uploads to `__outputs/<slug>/<deploymentId>/` and `__outputs/<slug>/latest.json`, which matches what `s3-reverse-proxy` resolves for `http://<slug>.localhost:8000`.

> **Frontend**: Implemented in `frontend/` using the **Shipyard Editorial** design system from Stitch (Light `#F6F5F1` and Dark `#0E0E10` modes, Space Grotesk / Inter / JetBrains Mono, `⌘K` quick search, live 6-step build pipeline tracker, `#111111` terminal log panel via Socket.io, and version history with one-click rollback).

---

## Local Development (End-to-End)

### Prerequisites
- Node.js 20+ and npm 10+
- Docker Desktop (for Kafka, ClickHouse, Postgres, and local `build-server` containers)
- Either an AWS S3 bucket (public-read on `__outputs/*`) **or** the built-in optional MinIO profile (`--profile local-s3`)

### 1. Install Dependencies

```bash
npm install
```

### 2. Start Local Infrastructure

Standard Compose stack (Kafka, ClickHouse, Postgres):

```bash
docker compose up -d
```

Or include optional local S3 (MinIO on API port `9002`, console port `9003`):

```bash
docker compose --profile local-s3 up -d
```

> **Port mapping note**: ClickHouse's native TCP port is mapped to host `9001` (HTTP remains `8123`), and optional MinIO API is mapped to host `9002` so neither collides with `api-server` on port `9000`.

The Compose file defines an explicit Docker network named `deploy-platform-net` so local `build-server` containers can reach Kafka at `kafka:29092` (and MinIO at `minio:9000`).

### 3. Build the `build-server` Docker Image

```bash
npm run build:builder-image
```

### 4. Configure Environment Files

Copy each service's `.env.example` to `.env`:

```bash
cp api-server/.env.example api-server/.env
cp s3-reverse-proxy/.env.example s3-reverse-proxy/.env
cp build-server/.env.example build-server/.env
cp frontend/.env.example frontend/.env
```

- **Using real AWS S3**: Set `AWS_REGION`, `AWS_S3_BUCKET`, `AWS_ACCESS_KEY_ID`, and `AWS_SECRET_ACCESS_KEY` in `api-server/.env` and `AWS_REGION` / `AWS_S3_BUCKET` in `s3-reverse-proxy/.env`.
- **Using local MinIO (`--profile local-s3`)**:
  - In `api-server/.env`:
    ```env
    AWS_REGION=us-east-1
    AWS_S3_BUCKET=deploy-outputs
    AWS_ACCESS_KEY_ID=minioadmin
    AWS_SECRET_ACCESS_KEY=minioadmin
    DOCKER_S3_ENDPOINT=http://minio:9000
    DOCKER_S3_FORCE_PATH_STYLE=true
    ```
  - In `s3-reverse-proxy/.env`:
    ```env
    AWS_REGION=us-east-1
    AWS_S3_BUCKET=deploy-outputs
    S3_ENDPOINT=http://localhost:9002
    S3_FORCE_PATH_STYLE=true
    ```

### 5. Run Prisma Migrations

```bash
npm run prisma:generate
npm run prisma:migrate
```

### 6. Start the Services

In separate terminals:

```bash
npm run dev:api       # http://localhost:9000 (BUILD_RUNNER=docker when NODE_ENV=development)
npm run dev:proxy     # http://localhost:8000
npm run dev:frontend  # http://localhost:5173
```

### 7. Test a Deployment

```bash
# 1. Create a project
curl -X POST http://localhost:9000/project \
  -H "Content-Type: application/json" \
  -d '{"gitURL":"https://github.com/SaltyAom/vite-react-starter.git","slug":"my-demo"}'

# 2. Trigger a deployment (replace <PROJECT_UUID> with data.project.id)
curl -X POST http://localhost:9000/deploy \
  -H "Content-Type: application/json" \
  -d '{"projectId":"<PROJECT_UUID>"}'

# 3. Inspect persisted ClickHouse logs
curl http://localhost:9000/logs/<DEPLOYMENT_ID>

# 4. Inspect deployment status
curl http://localhost:9000/deployments/<DEPLOYMENT_ID>

# 5. Open deployed app (once status is READY)
# http://my-demo.localhost:8000
```

> Most modern browsers resolve `*.localhost` to `127.0.0.1` automatically. If a CLI tool does not, use `curl -H "Host: my-demo.localhost:8000" http://127.0.0.1:8000/`.

---

## Versioned Deployments & Rollback

Every deployment writes to an immutable prefix:

```text
s3://<bucket>/__outputs/<slug>/<deploymentId>/
```

Old deployment folders are **never overwritten or deleted**. The active release is selected by:

```text
s3://<bucket>/__outputs/<slug>/latest.json
```

```json
{ "deploymentId": "<deploymentId>" }
```

### Rolling Back

1. Find the previous `deploymentId` you want to restore (from Postgres `deployments` table or `aws s3 ls s3://<bucket>/__outputs/<slug>/`).
2. Overwrite `latest.json`:
   ```bash
   echo '{"deploymentId":"<PREVIOUS_DEPLOYMENT_ID>"}' > latest.json
   aws s3 cp latest.json s3://<bucket>/__outputs/<slug>/latest.json \
     --content-type application/json \
     --cache-control "no-cache, no-store, must-revalidate"
   ```
3. `s3-reverse-proxy` caches `latest.json` in memory with a **30-second TTL**, so traffic switches to the rolled-back deployment within 30 seconds with zero rebuild.

---

## AWS Production Setup

### 1. S3 Bucket

1. Create a bucket (e.g., `my-deploy-platform-bucket`) in your target region.
2. Under **Block Public Access**, allow bucket policies if `s3-reverse-proxy` reads directly via HTTPS (`https://<bucket>.s3.<region>.amazonaws.com/__outputs/...`).
3. Add a bucket policy granting public `s3:GetObject` on `__outputs/*` (or put CloudFront with OAC in front for private buckets):
   ```json
   {
     "Version": "2012-10-17",
     "Statement": [
       {
         "Sid": "PublicReadDeployOutputs",
         "Effect": "Allow",
         "Principal": "*",
         "Action": "s3:GetObject",
         "Resource": "arn:aws:s3:::<AWS_S3_BUCKET>/__outputs/*"
       }
     ]
   }
   ```

### 2. IAM Roles & Policies

- **Build-server task role** (`react-deploy-build-server-task-role`): Trust principal `ecs-tasks.amazonaws.com`. Attach [`infra/iam-build-server-policy.json`](infra/iam-build-server-policy.json) (replace `<AWS_S3_BUCKET>`).
- **ECS task execution role** (`ecsTaskExecutionRole`): Attach AWS managed `AmazonECSTaskExecutionRolePolicy` (plus `secretsmanager:GetSecretValue` for Kafka SASL secrets referenced in the task definition).
- **API server IAM role / user**: Attach [`infra/iam-api-server-policy.json`](infra/iam-api-server-policy.json) (replace `<AWS_REGION>`, `<AWS_ACCOUNT_ID>`, `<ECS_CLUSTER_NAME>`).

### 3. Build & Push to ECR

Follow [`infra/ecr-commands.md`](infra/ecr-commands.md) to create the ECR repository, authenticate Docker, build for `linux/amd64`, and push `react-deploy-build-server:latest`.

### 4. ECS Fargate Cluster & Task Definition

1. Create an ECS cluster (Fargate capacity provider).
2. Create a security group for build tasks allowing **outbound** TCP `443` (GitHub, npm, S3, CloudWatch) and your Kafka broker port (e.g., `9092` / `9094` / `9096`). No inbound rules are required.
3. Fill in the placeholders in [`infra/ecs-task-definition.json`](infra/ecs-task-definition.json) and register it with `aws ecs register-task-definition --cli-input-json file://infra/ecs-task-definition.json`.
4. Note the resulting cluster ARN, task definition ARN, public subnet IDs, and security group ID, and set them in `api-server`'s environment variables (`NODE_ENV=production`, `BUILD_RUNNER=ecs`).

### 5. Managed Data Services

- **Postgres**: Amazon RDS for PostgreSQL → set `DATABASE_URL` and run `npm run prisma:deploy --workspace=api-server`.
- **ClickHouse**: ClickHouse Cloud (or self-hosted) → set `CLICKHOUSE_URL`, `CLICKHOUSE_USERNAME`, `CLICKHOUSE_PASSWORD`, `CLICKHOUSE_DATABASE`. `api-server` creates `log_events` automatically if absent.
- **Kafka**: Amazon MSK, Confluent Cloud, or Upstash Kafka → set `KAFKA_BROKERS`, `KAFKA_SSL=true`, `KAFKA_SASL_MECHANISM`, `KAFKA_SASL_USERNAME`, and `KAFKA_SASL_PASSWORD`. Ensure the `container-logs` topic exists with appropriate partitions and retention.

### 6. Wildcard DNS for `s3-reverse-proxy`

Point `*.deploy.yourdomain.com` to the load balancer / host running `s3-reverse-proxy` (port `8000` behind TLS termination), and set:
- `s3-reverse-proxy`: `BASE_DOMAIN=deploy.yourdomain.com`
- `api-server`: `PROXY_PROTOCOL=https`, `PROXY_BASE_DOMAIN=deploy.yourdomain.com`

---

## API & Socket.io Reference

| Endpoint | Description |
| --- | --- |
| `GET /health` | Service health check and active build runner (`docker` or `ecs`) |
| `GET /projects` | List all projects with active pointer, latest status, and deployment count |
| `POST /project` | Body `{ gitURL, slug? }` → validates with Zod, generates slug if omitted, persists to Postgres |
| `GET /deployments` | List recent deployments (supports `?projectId=` and `?limit=`) |
| `POST /deploy` | Body `{ projectId }` → creates `QUEUED` deployment, triggers Docker (dev) or ECS Fargate (prod), returns `{ status: "queued", deploymentId, url }` |
| `GET /deployments/:deploymentId` | Current deployment status, project slug, gitURL, URL, active pointer, and ECS task ARN |
| `POST /projects/:projectId/rollback` | Body `{ deploymentId }` → updates `__outputs/<slug>/latest.json` in S3 (and `active_deployment_id` in Postgres) to a prior `READY` deployment |
| `GET /logs/:deploymentId` | Historical build logs ordered chronologically from ClickHouse `log_events` |

### Socket.io Events (`http://localhost:9000`)

- Client emits `subscribe` with `"logs:<deploymentId>"` (and `unsubscribe` to leave).
- Server emits `subscribed` with `{ channel }`.
- Server emits `message` with `{ eventId, deploymentId, log, timestamp }` for each log line.
- Server emits `status` with `{ deploymentId, status }` on `QUEUED → IN_PROGRESS → READY | FAIL` transitions.
