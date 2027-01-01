# Release checks for developers

## Reproduce a pinned failure

From a clean checkout use Node 24, Git, tar and Google Chrome, then run `node reproduce.mjs`. The command installs locked dependencies if missing, obtains the Cognizant repository without checking out a branch, extracts pinned source and runs Chrome. Set CHROME to override executable discovery. Keep ORIGINS unset. The expected duplicate is an assertion in this reproduction, so the command succeeds only for the expected matrix. The nine cells include both the oldest and current caller with both network versions. Read dist/reproduction.json for versions and evidence.

The CLI gives Playwright a new temporary Chrome profile. It intercepts requests at the five local origins, serves files from dist and blocks other origins. It does not depend on a running development server. The browser test in workflow.mjs instead exercises real HTTP servers or the public HTTPS deployment. Close a running development server before using npm run workflow. Use separate clones for concurrent builds. The historical upstream scripted-router harness in proof/browser.mjs is separate.

## Author a scenario

Copy examples/harbor.json. Pick the caller revisions, the three releases and the field required for success. For example, require four tours by setting expect.minimum to 4. Use examples/inventory.json for a synthetic write in a fresh tab, or examples/missing.json for a seeded missing field. Only the built-in fixture identifiers are accepted. Adding another scenario for these sites requires no runner changes. A new site adapter requires code review.

The version 1 schema is sdk/scenario.schema.json. sdk/validate.mjs checks cross-field relationships before launching Chrome. TypeScript consumers can use the helpers in sdk/index.ts.

```ts
import {scenario,withCallers} from './sdk/index'
const stock = scenario({
 version:1, site:'inventory', consent:true, action:'reserve_unit',
 callers:['2e60b89','7d00d2b'],
 releases:{previous:'working',update:'accepted-only',rollback:'working'},
 expect:{field:'stock',minimum:1,stateChange:true}
})
console.log(JSON.stringify(withCallers(stock,['7d00d2b'])))
```

## Use in a release pipeline

```sh
node cli.mjs run examples/harbor.json
node cli.mjs compare examples/inventory.json --save
node cli.mjs replay relaylab-report.json
npm run verify
```

Run probes the update alone. Compare runs all three columns and --save writes a local JSON report. Replay runs the pinned comparison again and compares verdicts. Exported browser reports contain a Markdown issue summary and substitute stable aliases for private identifiers. They reproduce registration topology, not original names or third-party services. Use only trusted reports from the same release. The JSON is printed on stdout. Exit 0 means update passes, 1 means a measured update failure, and 2 means missing evidence, mismatched replay, invalid input or setup failure. A known failing replay with matching verdicts still exits 1. The fixture verification suite checks these codes explicitly. RELAYLAB_TIMEOUT_MS controls the browser deadline.

The GitHub Actions workflow runs the deterministic suite on Windows and Linux and uploads only fixture results. Never upload raw logs or Chrome profiles. Production rechecks and model calls are outside CI.

## What the benchmark measures

[Measured results](proof/benchmarks.json) cover three callers and three release states for each of three scenarios. The oracle expects one duplicate registration in Harbor Tours, three missing fields in a copy of the observed update receipt and three accepted reservations with no stock decrease. All nine baseline cells and all nine restored cells should pass. Only the duplicate registration is based on issue #245. The missing field is removed by the test adapter. The inventory registry runs a synthetic action in memory. No real write is issued.

A false verdict is a cell that differs from its fixture oracle. The suite rejects unknowns as mismatches in this controlled sample. Elapsed times include browser launch and are single observations. They do not estimate customer outage rates or general reliability. A conformance pass addresses a single site's interface. The upstream linking test exercises partner behavior. This matrix asks which pinned caller lost a working outcome after a particular release and whether restoring the file repairs it. External validation remains outstanding.

## Router replay and diagnosis

After cloning the upstream source as in README.md, run `node proof/replay-router.mjs`. This is an additional historical test using the official C9 scripted model router with the synthetic Harbor Tours and guesthouse pages. It needs the upstream harness ports free. It extracts the pinned sources into a new ignored proof/browser-* workspace and narrows the upstream suite to the partner read. Do not publish the raw workspace. The upstream launcher owns the Chrome process and profile.

[Sanitized C9 events](proof/router-proof.json) link the mismatch to the second chat request, at zero-based event index 1. The baseline selected the tour read. The broken pair responded with a duplicate registration error before a receipt. Its trace status was OK. The response disclosed the error. This is not evidence of a silent customer outage. The replay compares choices, consent, receipts and normalized responses across fresh sessions and ignores wall-clock differences. The control verifies that the newest caller can use the old network. The original baseline verifies the same for the oldest caller.

## Optional model evaluation

The browser comparison is deterministic. The chat guide uses a visitor-configured provider, and needs one explicit consent per run. The separate operator-side evaluator reads nine verdicts only. It cannot change them. Set RELAYLAB_MODEL_KEY and RELAYLAB_MODEL only in a trusted operator process and explicitly run `node sdk/evaluate.mjs --live dist/reproduction.json`. This can incur provider charges. One fixed OpenAI endpoint, one call per invocation, no redirects or retries, a 120 completion token cap, 30-second timeout and one-minute cooldown per local working directory limit usage. Do not deploy this as a public endpoint. This is an evaluation of interpreting the matrix, not a live end-to-end agent benchmark. Keep the result separate from fixture data. Use `node sdk/evaluate.test.mjs` to check the adapter without a key.

## Release review

- [Official rules](https://cognizant-agenticweb.devpost.com/rules) checked for the January 11, 2027 deadline at 08:00 Pacific. Provide the site URL, English description and screenshots. Have an entrant explain the running demo in a video under two minutes, then provide a public YouTube link. The silent MP4 alone is insufficient.
- Cognizant Agentic Web sources carry Apache-2.0. The build copies LICENSE and CHANGES.txt into each origin. RelayLab adapts the site mount, tool registration, bridge policy and HTML preload hints. Review dependencies and ownership with the team before choosing a license for original code. The repository stays private pending approval.
- Run the [independent trial](TRIAL.md) before reporting user outcomes.

