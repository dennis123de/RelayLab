# Public demo verification

Open https://relaylab-d123.vercel.app/ in a fresh Chrome profile. No sign-in or API key is needed for Run comparison. The optional AI guide requires a provider key and separate one-use consent. Do not use sensitive data.

After the README setup and build, run `node workflow.mjs --production`. The public browser test uses the deployed UI and locally generated example files. It checks one-use permission directly at the action boundary, eight passing cells, one duplicate registration, recovery with four tours, imports, invalid JSON, report download, replay, mobile layout and caller outage handling. The outage simulation intentionally takes about 54 seconds. Allow a few minutes overall.

[Desktop evidence](production.png) · [Mobile evidence](mobile-public.png) · [Official scripted result](stage1-public.txt)

The production suite passed. The public Stage 1 checker ran with --scripted-only. It did not test a paid model. Its simulated visitor did not grant partner consent. The browser suite separately exercised the allowed and denied paths. An earlier check timed out on the first model request. Rerun cold and investigate recurring latency before judging.

## Operations

These are independent Vercel production deployments from static build outputs. Git pushes do not redeploy them. Build with ORIGINS set to this exact comma-separated value in site, caller0, caller1, caller2 and publisher order.

```
https://relaylab-d123.vercel.app,https://relaylab-r1-d123.vercel.app,https://relaylab-r2-d123.vercel.app,https://relaylab-r3-d123.vercel.app,https://relaylab-tours-d123.vercel.app
```

Deploy each dist subdirectory separately to the matching project with no framework. Allow cross-origin reads of public files. The site uses no-store and fixture JavaScript uses a five-minute cache. The tour bridge accepts the three fixed caller origins and exposes a synthetic read. Each frame times out after 18 seconds. Unknown results are not verified regressions.

Before judging, run the public suite and check the five Vercel projects for deployment errors and usage limits. No continuous monitor is configured. For an outage, check the failing origin and CORS headers, restore its last known good production deployment in Vercel, allow five minutes for caches, and rerun the suite in a fresh profile. Keep all five aliases stable.
