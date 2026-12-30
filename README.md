# PoolCalc

Concurrency pool, Little's Law, tail-latency headroom, and API cost capacity planner built as a zero-dependency Cloudflare Worker.

## Endpoints

- `GET /` — Interactive dark/light web UI with workload presets and scaling curve.
- `GET /health` — Returns `200 OK` with `{"ok":true}`.
- `POST /api/calc` — Computes recommended concurrency pool size, hard semaphore cap, p50/p95 in-flight requests, peak RSS memory footprint, and hourly/daily/monthly API spend.

### Example `POST /api/calc`

```bash
curl -X POST https://your-worker.workers.dev/api/calc \
  -H 'Content-Type: application/json' \
  -d '{"rps":120,"p50Ms":85,"p95Ms":290,"targetUtilPct":75,"memPerReqKb":256,"costPer1k":2.5}'
```