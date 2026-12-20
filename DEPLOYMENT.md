# Deployment

The Docker image builds the React UI and serves it with Express on port 3002.
Use Node.js 20 for a deployment without Docker. See the [README](README.md) for
configuration defaults, API routes, and clinical limitations.

## Render

Create a Blueprint service from `render.yaml` and set `GEMINI_API_KEY` as a secret.
The service deploys branch `profile-v2` and retains the configured primary and
fallback Gemini models. The free plan sleeps when idle; restarts discard jobs,
profiles, and response caches held in memory.

`/api/health` reports the configured models, revision, Sansys host, and whether a
Gemini key is configured. It does not make an upstream connectivity request.
Use the revision to check which release is running.

## Docker Compose

Copy `.env.example` to `.env`, set the Gemini key, and configure the Sansys URL
reachable from the container. Then run:

```sh
docker compose up -d --build
docker compose ps
docker compose logs -f patient-episode-profile
```

Compose publishes port 3002 to the host loopback interface by default.
`PROFILE_BIND_ADDRESS` and `PROFILE_HOST_PORT` are optional Compose-only host
settings; they do not configure the application pipeline.

## Mount under an existing clinical host

Set `APP_BASE_PATH=/patient-profile/` before building and at runtime.
Compose passes the same value to both. For a manual image build, pass
`--build-arg APP_BASE_PATH=/patient-profile/` and set the runtime environment too.
A Render subpath deployment also needs its Blueprint health-check path changed
to `/patient-profile/api/health` and the matching Docker build argument.

Preserve the prefix when forwarding requests to Express:

```nginx
location /patient-profile/ {
    proxy_pass http://127.0.0.1:3002;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

Open `/patient-profile/?dfn=PAT200005` to load a test chart.
Keep the route behind the clinical host's authenticated ingress. The application
does not supply authentication or authorization, and makes read-only requests
to Sansys. Profile generation does not update chart records.

## Without Docker

```sh
npm ci
cp .env.example .env
npm run build
npm start
```

Set the key and Sansys URL before starting. Run the service with the repository
as its working directory. Production hosts should provide secrets as environment
variables and set `NODE_ENV=production` to preserve their precedence over files.
