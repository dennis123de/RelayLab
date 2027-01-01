# RelayLab

[CLI, SDK and benchmarks](DEVELOPERS.md) · [Open the public demo](https://relaylab-d123.vercel.app/) · [Production test record](proof/production.md)

**Know which callers your update will leave behind.**

Harbor Tours rebuilds its agent network. Its current browser runtime still returns four tours. A partner running an older copy can’t even load the tool table. Can Harbor Tours restore access without asking the partner to upgrade?

**Yes, in this reproduction.** Keep the new publisher runtime. Restore the previous network JSON. All three tested callers can read the tours again.

[Browser evidence](proof/frames.json) · [Upstream issue #245](https://github.com/cognizant-ai-labs/agentic-web/issues/245) · [Browser probe](caller.js)

| Caller runtime | Previous file | Rebuilt file | Publisher restores previous file |
| --- | --- | --- | --- |
| `2e60b89` | 4 tours | Duplicate tool | 4 tours |
| `7c2644a` | 4 tours | 4 tours | 4 tours |
| `7d00d2b` | 4 tours | 4 tours | 4 tours |

![RelayLab release comparison in Chrome](proof/matrix.png)

## Try the release in one minute

1. Select **Run comparison**. Watch the same three callers read the previous network, the rebuild and the restored network.
2. Select the broken cell. The rebuild explicitly lists `website_get_tours_state`. The oldest runtime also registers it automatically. The duplicate stops tool registration before a read can happen.
3. Inspect the rollback column. Each fresh read returns four tours and ten page facts. Replay to repeat the experiment.

The publisher runs `7d00d2b` throughout. Rollback reuses the file from `ffae6f2` in a fresh frame. This simulates a release choice without changing a production deployment. A publisher should check that the old file still describes its current actions before restoring it.

## How it works

A static page opens three sandboxed caller origins. Each pinned runtime builds its tool table and dispatches a read against a fifth origin hosting the Harbor Tours fixture. The parent checks the sender, origin and request ID before accepting evidence. A timeout is inconclusive. The browser performs the work. Playwright only automates verification.

RelayLab exposes the same comparison as a read action to its own release guide. The direct comparison needs no model key. The optional guide uses a visitor-provided key.

## Run locally

Use Node.js 24, Git, tar and Chrome. On other installations set CHROME to the browser executable. From the repository root run

```sh
npm ci
git clone --no-checkout https://github.com/cognizant-ai-labs/agentic-web.git proof/upstream
npm run build
npm start
```

Open http://127.0.0.1:4400/ in Chrome. Keep this exact host. The fixtures use localhost on ports 4401–4404 so the app's host cookie stays off fixture requests. Stop the server before running either check.

```sh
npm test
git -C proof/upstream archive -o ../lab.tar 7d00d2b conformance skills/agentify-website
mkdir proof/lab
tar -xf proof/lab.tar -C proof/lab
npm run check
```

The browser test asserts all nine verdicts and successful read counts. The upstream local checker uses a scripted model to exercise the site interface. Run both checks because the checker can restrict cross-origin traffic.

## Deployment and limits

Set ORIGINS before building to five comma-separated HTTPS origins without trailing slashes. Deploy dist/site, dist/caller0, dist/caller1, dist/caller2 and dist/publisher in that order to separate hosts. Preserve the generated CORS headers and allow framing of the fixtures. Verify the deployed URLs in Chrome and rerun upstream conformance against the public site.

These are three official revisions and one controlled read from the [Cognizant Agentic Web examples](https://github.com/cognizant-ai-labs/agentic-web/tree/7d00d2b/examples/harbor_tours_agentified). The results identify runtime compatibility. They cannot identify actual partners, estimate outage prevalence or prove that a booking completed. No third-party sites are scanned.

## Check your own releases

Choose **Import releases**, select two Agentic Web network JSON files, then confirm the shared agent name and expected website tool. Use **How it works** to download a sample pair. Select any matrix cell to inspect each stage. **Export JSON** saves the decision, caller SHAs, aliased tool names and per-run evidence. Review names before sharing.

The imported check runs the selected agent's website tool references and website toolbox definitions through the three official registries. It supplies one simulated, allowed bridge action. Partner URLs, prompts, secrets, non-website tools and executable implementations are outside the projection. No uploaded action runs. A pass here establishes registration under those assumptions. The live Harbor Tours demo separately verifies a read. A regression requires a passing baseline and a broken update on the same caller.

[Mobile preview](proof/mobile.png) · [Screen recording](proof/walkthrough.mp4) · [Devpost draft](SUBMISSION.md)

### End-to-end checks

After building, with ports free, run `npm run workflow` for uploads, invalid JSON, inventory registration, report download, replay, phone layout and a blocked caller. Use `npx playwright-core install ffmpeg` and `npm run record` to regenerate the silent demo. Chrome and the automated test runner are development dependencies only.

### Prepare a five-host deployment

Use a dedicated host with Docker Compose and DNS for your domain plus caller0, caller1, caller2 and publisher subdomains. Point all five at that host and expose ports 80 and 443. From a clean checkout with the upstream clone, replace the example domain below.

```sh
node deploy.mjs lab.example.org
docker compose up -d
```

Keep the generated dist directory paired with its domain. Run local builds in a different checkout. Caddy serves only the five static directories. Check TLS, then run the demo and official public conformance check before sharing the URL. A local scripted pass does not validate DNS, live model credentials or public conformance.


