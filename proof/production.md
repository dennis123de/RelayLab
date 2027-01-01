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

## Public verification after the SDK release

The app and the publisher are the two sites with agent networks. The other three origins are isolated caller frames with no public network. Check those as callers using the partner checker, not as standalone chat sites.

- [RelayLab, scripted site check](stage1-public.txt)
- [Publisher, scripted site check](stage1-publisher.txt)
- [RelayLab and all three publisher callers, official partner checks](partner-checks.txt)

The publisher's unmodified example network references local example peers. They are unused by this test. The checker could not confirm a reservation action. The demo bridge registers only a read. Do not infer successful writes. On the app, the page driver sometimes missed the AI controls during loading, including a P1 failure while other browser tests were running. The separate final scripted run passed. No live paid provider call was performed.

In the one-use consent test the initial denied call made no publisher request. After the grant the action returned eight passes and one regression. Fetching completed evidence did not trigger another read. A second comparison required permission again. The public browser test also covers navigation with arrow keys, cell replay, invalid JSON, anonymous exports, a custom stock projection, narrow layouts and the blocked-origin case. The outage test denies the first caller in Chrome's frame policy, so it does not disable caching for the healthy callers.

The release check does not open an arbitrary site. It uses five fixed origins, three concurrent probes per stage, one comparison at a time, a 1.2-second minimum start interval per tab, an 18-second frame deadline, two 1 MB input limits and at most 500 tools per file. Names are replaced by consistent aliases before projection. These bounds protect one browser session. They do not constitute shared server rate limiting.
