const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'"
};

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...SECURITY_HEADERS
    }
  });
}

function computeCapacity(input) {
  const rps = Math.max(0.01, Math.min(1000000, Number(input.rps) || 50));
  const p50Ms = Math.max(0.1, Math.min(300000, Number(input.p50Ms) || 120));
  const p95Ms = Math.max(p50Ms, Math.min(600000, Number(input.p95Ms) || 350));
  const targetUtilPct = Math.max(10, Math.min(95, Number(input.targetUtilPct) || 75));
  const memPerReqKb = Math.max(0, Math.min(1048576, Number(input.memPerReqKb) || 128));
  const costPer1k = Math.max(0, Math.min(100000, Number(input.costPer1k) || 0));

  const util = targetUtilPct / 100;
  const avgInFlight = rps * (p50Ms / 1000);
  const p95InFlight = rps * (p95Ms / 1000);
  const tailRatio = p95Ms / p50Ms;

  // Recommended pool/semaphore limit covers p95 burst with target utilization headroom
  const blendedInFlight = avgInFlight * 0.4 + p95InFlight * 0.6;
  const recommendedPool = Math.max(1, Math.ceil(blendedInFlight / util));
  const hardLimit = Math.max(recommendedPool + 1, Math.ceil((p95InFlight * 1.25) / util));

  // Effective utilization at recommended pool under p50 and p95
  const p50PoolUtil = Math.min(100, (avgInFlight / recommendedPool) * 100);
  const p95PoolUtil = Math.min(100, (p95InFlight / recommendedPool) * 100);

  // Memory footprint in MB
  const steadyMemMb = (avgInFlight * memPerReqKb) / 1024;
  const peakMemMb = (hardLimit * memPerReqKb) / 1024;

  // API Cost projections
  const costPerSec = (rps / 1000) * costPer1k;
  const costPerHour = costPerSec * 3600;
  const costPerDay = costPerHour * 24;
  const costPerMonth = costPerDay * 30;

  // Risk assessment
  let riskLevel = 'healthy';
  let riskNote = 'Balanced headroom for normal traffic and tail spikes.';
  if (tailRatio >= 4 || p95PoolUtil > 92) {
    riskLevel = 'high';
    riskNote = 'Severe tail amplification (p95/p50 >= 4x). Enable load shedding, hedged requests, or strict timeouts.';
  } else if (tailRatio >= 2.5 || p95PoolUtil > 80) {
    riskLevel = 'elevated';
    riskNote = 'Moderate tail spread. Keep queue depth bounded to prevent cascading latency.';
  }

  // Scaling curve across 5 RPS multipliers
  const multipliers = [0.25, 0.5, 1, 1.5, 2];
  const curve = multipliers.map((m) => {
    const r = Number((rps * m).toFixed(2));
    const inflight = r * (p95Ms / 1000);
    const pool = Math.max(1, Math.ceil((r * ((p50Ms * 0.4 + p95Ms * 0.6) / 1000)) / util));
    return {
      label: m + 'x (' + r + ' rps)',
      rps: r,
      p95InFlight: Number(inflight.toFixed(2)),
      recommendedPool: pool
    };
  });

  return {
    inputs: { rps, p50Ms, p95Ms, targetUtilPct, memPerReqKb, costPer1k },
    metrics: {
      avgInFlight: Number(avgInFlight.toFixed(2)),
      p95InFlight: Number(p95InFlight.toFixed(2)),
      tailRatio: Number(tailRatio.toFixed(2)),
      recommendedPool,
      hardLimit,
      p50PoolUtil: Number(p50PoolUtil.toFixed(1)),
      p95PoolUtil: Number(p95PoolUtil.toFixed(1)),
      steadyMemMb: Number(steadyMemMb.toFixed(2)),
      peakMemMb: Number(peakMemMb.toFixed(2)),
      costPerHour: Number(costPerHour.toFixed(2)),
      costPerDay: Number(costPerDay.toFixed(2)),
      costPerMonth: Number(costPerMonth.toFixed(2)),
      riskLevel,
      riskNote
    },
    curve
  };
}

const HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>PoolCalc — Concurrency, Tail Latency &amp; API Cost Planner</title>
  <style>
    :root {
      --bg: #0b0f17;
      --surface: #131a26;
      --surface-2: #1a2333;
      --border: #263248;
      --text: #e8eef8;
      --muted: #93a4bf;
      --accent: #38bdf8;
      --accent-2: #818cf8;
      --ok: #34d399;
      --warn: #fbbf24;
      --bad: #f87171;
      --radius: 12px;
      --font: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
      --mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }
    [data-theme="light"] {
      --bg: #f4f7fb;
      --surface: #ffffff;
      --surface-2: #eef2f8;
      --border: #d5dfec;
      --text: #0f172a;
      --muted: #475569;
      --accent: #0284c7;
      --accent-2: #4f46e5;
      --ok: #059669;
      --warn: #d97706;
      --bad: #dc2626;
    }
    *, *::before, *::after { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      max-width: 100%;
      overflow-x: hidden;
      background: var(--bg);
      color: var(--text);
      font-family: var(--font);
      line-height: 1.5;
    }
    .wrap {
      width: 100%;
      max-width: 1040px;
      margin: 0 auto;
      padding: 20px 16px 48px;
    }
    header {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      margin-bottom: 20px;
      padding-bottom: 16px;
      border-bottom: 1px solid var(--border);
    }
    .brand h1 {
      margin: 0;
      font-size: clamp(1.35rem, 4vw, 1.75rem);
      letter-spacing: -0.02em;
    }
    .brand p {
      margin: 4px 0 0;
      color: var(--muted);
      font-size: 0.92rem;
    }
    .theme-btn {
      background: var(--surface);
      color: var(--text);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 8px 12px;
      font-size: 0.85rem;
      cursor: pointer;
    }
    .presets {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      margin-bottom: 18px;
    }
    .preset-btn {
      background: var(--surface);
      color: var(--text);
      border: 1px solid var(--border);
      border-radius: 999px;
      padding: 6px 12px;
      font-size: 0.82rem;
      cursor: pointer;
      transition: border-color 0.15s;
    }
    .preset-btn:hover { border-color: var(--accent); }
    .grid {
      display: grid;
      grid-template-columns: 1fr;
      gap: 18px;
    }
    @media (min-width: 820px) {
      .grid { grid-template-columns: 360px 1fr; align-items: start; }
    }
    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 18px;
      max-width: 100%;
    }
    .card h2 {
      margin: 0 0 14px;
      font-size: 1.05rem;
      font-weight: 600;
    }
    .field {
      margin-bottom: 12px;
    }
    .field label {
      display: flex;
      justify-content: space-between;
      font-size: 0.84rem;
      color: var(--muted);
      margin-bottom: 5px;
    }
    .field input {
      width: 100%;
      padding: 9px 11px;
      border-radius: 8px;
      border: 1px solid var(--border);
      background: var(--surface-2);
      color: var(--text);
      font-family: var(--mono);
      font-size: 0.92rem;
    }
    .field input:focus {
      outline: 2px solid var(--accent);
      border-color: transparent;
    }
    .calc-btn {
      width: 100%;
      margin-top: 6px;
      padding: 11px 16px;
      border: none;
      border-radius: 8px;
      background: linear-gradient(135deg, var(--accent), var(--accent-2));
      color: #fff;
      font-weight: 600;
      font-size: 0.95rem;
      cursor: pointer;
    }
    .kpis {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 12px;
      margin-bottom: 16px;
    }
    @media (min-width: 560px) {
      .kpis { grid-template-columns: repeat(3, minmax(0, 1fr)); }
    }
    .kpi {
      background: var(--surface-2);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 12px;
      min-width: 0;
    }
    .kpi-label {
      font-size: 0.76rem;
      color: var(--muted);
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }
    .kpi-val {
      font-family: var(--mono);
      font-size: 1.25rem;
      font-weight: 700;
      margin-top: 4px;
      word-break: break-word;
    }
    .kpi-sub {
      font-size: 0.76rem;
      color: var(--muted);
      margin-top: 2px;
    }
    .banner {
      padding: 12px 14px;
      border-radius: 10px;
      font-size: 0.88rem;
      margin-bottom: 16px;
      border: 1px solid var(--border);
      background: var(--surface-2);
    }
    .banner.healthy { border-left: 4px solid var(--ok); }
    .banner.elevated { border-left: 4px solid var(--warn); }
    .banner.high { border-left: 4px solid var(--bad); }
    .bars { display: flex; flex-direction: column; gap: 10px; }
    .bar-row { display: grid; grid-template-columns: 118px 1fr 56px; align-items: center; gap: 10px; font-size: 0.82rem; }
    .bar-track { height: 12px; background: var(--surface-2); border-radius: 999px; overflow: hidden; border: 1px solid var(--border); }
    .bar-fill { height: 100%; background: linear-gradient(90deg, var(--accent), var(--accent-2)); border-radius: 999px; }
    .mono { font-family: var(--mono); }
    .footer-note { margin-top: 16px; font-size: 0.8rem; color: var(--muted); }
  </style>
</head>
<body>
  <div class="wrap">
    <header>
      <div class="brand">
        <h1>PoolCalc</h1>
        <p>Little's Law concurrency pool, tail-latency headroom &amp; API cost planner</p>
      </div>
      <button type="button" class="theme-btn" id="themeToggle">Toggle Theme</button>
    </header>

    <div class="presets" aria-label="Workload presets">
      <button type="button" class="preset-btn" data-preset="screenshot">Screenshot API (p50 10.4s, $54/1k)</button>
      <button type="button" class="preset-btn" data-preset="ndjson">NDJSON Ingest (400 rps, 512KB/req)</button>
      <button type="button" class="preset-btn" data-preset="edge">Fast Edge API (1200 rps, p50 18ms)</button>
      <button type="button" class="preset-btn" data-preset="fx">Exchange Rate API (25 rps, $21.6/1k)</button>
    </div>

    <div class="grid">
      <section class="card">
        <h2>Workload Parameters</h2>
        <form id="calcForm">
          <div class="field">
            <label for="rps"><span>Target Throughput (RPS)</span><span class="mono">req/s</span></label>
            <input id="rps" name="rps" type="number" step="any" min="0.01" value="120" required>
          </div>
          <div class="field">
            <label for="p50Ms"><span>p50 Latency</span><span class="mono">ms</span></label>
            <input id="p50Ms" name="p50Ms" type="number" step="any" min="0.1" value="85" required>
          </div>
          <div class="field">
            <label for="p95Ms"><span>p95 Tail Latency</span><span class="mono">ms</span></label>
            <input id="p95Ms" name="p95Ms" type="number" step="any" min="0.1" value="290" required>
          </div>
          <div class="field">
            <label for="targetUtilPct"><span>Target Pool Utilization</span><span class="mono">%</span></label>
            <input id="targetUtilPct" name="targetUtilPct" type="number" step="1" min="10" max="95" value="75" required>
          </div>
          <div class="field">
            <label for="memPerReqKb"><span>In-Flight Memory / Req</span><span class="mono">KB</span></label>
            <input id="memPerReqKb" name="memPerReqKb" type="number" step="any" min="0" value="256" required>
          </div>
          <div class="field">
            <label for="costPer1k"><span>Upstream API Cost / 1k Calls</span><span class="mono">USD</span></label>
            <input id="costPer1k" name="costPer1k" type="number" step="any" min="0" value="2.5" required>
          </div>
          <button type="submit" class="calc-btn" id="submitBtn">Compute Pool Capacity</button>
        </form>
      </section>

      <section class="card" aria-live="polite">
        <h2>Capacity &amp; Cost Breakdown</h2>
        <div id="riskBanner" class="banner healthy">Calculating...</div>
        <div class="kpis">
          <div class="kpi">
            <div class="kpi-label">Recommended Pool</div>
            <div class="kpi-val" id="kPool">--</div>
            <div class="kpi-sub" id="kHard">Hard cap: --</div>
          </div>
          <div class="kpi">
            <div class="kpi-label">In-Flight (p50 / p95)</div>
            <div class="kpi-val" id="kInFlight">--</div>
            <div class="kpi-sub" id="kTail">Tail ratio: --</div>
          </div>
          <div class="kpi">
            <div class="kpi-label">Pool Util (p50 / p95)</div>
            <div class="kpi-val" id="kUtil">--</div>
            <div class="kpi-sub">Headroom check</div>
          </div>
          <div class="kpi">
            <div class="kpi-label">Peak In-Flight RSS</div>
            <div class="kpi-val" id="kMem">--</div>
            <div class="kpi-sub" id="kSteadyMem">Steady: --</div>
          </div>
          <div class="kpi">
            <div class="kpi-label">Daily API Spend</div>
            <div class="kpi-val" id="kDayCost">--</div>
            <div class="kpi-sub" id="kHourCost">Hourly: --</div>
          </div>
          <div class="kpi">
            <div class="kpi-label">Monthly API Spend</div>
            <div class="kpi-val" id="kMonthCost">--</div>
            <div class="kpi-sub">30-day projection</div>
          </div>
        </div>

        <h2>Scaling Curve (Recommended Pool vs Load)</h2>
        <div class="bars" id="curveBars"></div>
        <p class="footer-note">Formula: Little's Law <span class="mono">L = &lambda; &times; W</span> blended across p50/p95 with utilization headroom. API endpoint: <span class="mono">POST /api/calc</span>.</p>
      </section>
    </div>
  </div>

  <script>
    const PRESETS = {
      screenshot: { rps: 5, p50Ms: 10400, p95Ms: 25600, targetUtilPct: 70, memPerReqKb: 2048, costPer1k: 54 },
      ndjson: { rps: 400, p50Ms: 4.2, p95Ms: 18.5, targetUtilPct: 75, memPerReqKb: 512, costPer1k: 0 },
      edge: { rps: 1200, p50Ms: 18, p95Ms: 52, targetUtilPct: 80, memPerReqKb: 64, costPer1k: 0.15 },
      fx: { rps: 25, p50Ms: 4404, p95Ms: 5827, targetUtilPct: 75, memPerReqKb: 128, costPer1k: 21.6 }
    };

    const form = document.getElementById('calcForm');
    const themeToggle = document.getElementById('themeToggle');
    const prefersLight = window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches;
    if (prefersLight) document.documentElement.setAttribute('data-theme', 'light');

    themeToggle.addEventListener('click', () => {
      const isLight = document.documentElement.getAttribute('data-theme') === 'light';
      document.documentElement.setAttribute('data-theme', isLight ? 'dark' : 'light');
    });

    document.querySelectorAll('.preset-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const p = PRESETS[btn.dataset.preset];
        if (!p) return;
        Object.keys(p).forEach((k) => {
          const el = document.getElementById(k);
          if (el) el.value = p[k];
        });
        runCalc();
      });
    });

    function fmtUsd(n) {
      return '$' + Number(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }

    async function runCalc() {
      const payload = {
        rps: Number(document.getElementById('rps').value),
        p50Ms: Number(document.getElementById('p50Ms').value),
        p95Ms: Number(document.getElementById('p95Ms').value),
        targetUtilPct: Number(document.getElementById('targetUtilPct').value),
        memPerReqKb: Number(document.getElementById('memPerReqKb').value),
        costPer1k: Number(document.getElementById('costPer1k').value)
      };

      const res = await fetch('/api/calc', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      const m = data.metrics;

      const banner = document.getElementById('riskBanner');
      banner.className = 'banner ' + m.riskLevel;
      banner.textContent = m.riskNote;

      document.getElementById('kPool').textContent = m.recommendedPool.toLocaleString();
      document.getElementById('kHard').textContent = 'Hard cap: ' + m.hardLimit.toLocaleString();
      document.getElementById('kInFlight').textContent = m.avgInFlight + ' / ' + m.p95InFlight;
      document.getElementById('kTail').textContent = 'Tail ratio: ' + m.tailRatio + 'x';
      document.getElementById('kUtil').textContent = m.p50PoolUtil + '% / ' + m.p95PoolUtil + '%';
      document.getElementById('kMem').textContent = m.peakMemMb + ' MB';
      document.getElementById('kSteadyMem').textContent = 'Steady: ' + m.steadyMemMb + ' MB';
      document.getElementById('kDayCost').textContent = fmtUsd(m.costPerDay);
      document.getElementById('kHourCost').textContent = 'Hourly: ' + fmtUsd(m.costPerHour);
      document.getElementById('kMonthCost').textContent = fmtUsd(m.costPerMonth);

      const maxPool = Math.max(...data.curve.map((c) => c.recommendedPool), 1);
      const bars = document.getElementById('curveBars');
      bars.innerHTML = '';
      data.curve.forEach((c) => {
        const pct = Math.max(4, Math.round((c.recommendedPool / maxPool) * 100));
        const row = document.createElement('div');
        row.className = 'bar-row';
        row.innerHTML = '<span class="mono">' + c.label + '</span>' +
          '<div class="bar-track"><div class="bar-fill" style="width:' + pct + '%"></div></div>' +
          '<span class="mono" style="text-align:right">' + c.recommendedPool + '</span>';
        bars.appendChild(row);
      });
    }

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      runCalc();
    });

    runCalc();
  </script>
</body>
</html>`;

export default {
  async fetch(request) {
    const url = new URL(request.url);

    if (request.method === 'GET' && url.pathname === '/health') {
      return jsonResponse({ ok: true });
    }

    if (request.method === 'POST' && url.pathname === '/api/calc') {
      try {
        const body = await request.json();
        return jsonResponse(computeCapacity(body || {}));
      } catch {
        return jsonResponse({ error: 'Invalid JSON payload' }, 400);
      }
    }

    if (request.method === 'GET' && url.pathname === '/') {
      return new Response(HTML, {
        status: 200,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          ...SECURITY_HEADERS
        }
      });
    }

    return jsonResponse({ error: 'Not Found' }, 404);
  }
};