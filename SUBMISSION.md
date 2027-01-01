# RelayLab submission draft

**Know which callers your update will leave behind.**

[Open RelayLab](https://relaylab-d123.vercel.app/) · [Desktop screenshot](proof/production.png) · [Phone screenshot](proof/mobile-public.png)

### Inspiration

A website can update its network and keep working in its own browser while breaking a partner's older runtime. Cognizant's [issue #245](https://github.com/cognizant-ai-labs/agentic-web/issues/245) gave us a concrete failure we could reproduce.

### What it does

RelayLab compares the old file, update and rollback through three real browser runtimes. In Harbor Tours, the oldest caller registers the same website tool twice. The trace shows the exact failure. Restoring the previous network while keeping the new publisher runtime brings all three reads back.

Developers can also import two networks and check a chosen website tool against a simulated bridge. Download the report to attach to a release review.

### How we built it

Five origins separate the UI, three caller runtimes and publisher. Fresh frames load pinned official JavaScript. The test uses the official tool registry and the tour fixture's read bridge. The site's release guide can run the demo using a visitor's model provider.

### Challenges and evidence

Different ports separated JavaScript origins but shared cookies. The official checker caught a test key crossing that boundary. We moved the site and fixtures to separate hosts and rechecked. The browser suite also blocks one caller to verify that a missing response remains unknown.

### What we verified

We compared three releases across three pinned runtimes for each of three controlled scenarios. All 27 verdicts matched the fixture expectations. One scenario reproduces the historical duplicate tool defect. Two deliberately seeded examples demonstrate a missing field and an accepted action with no corresponding change in stock. We also replayed a synthetic browser conversation using the official scripted router.

### Limits and next steps

Our sample has three runtime revisions and one live fixture read. It doesn't measure deployment prevalence. Imported checks establish registration only. Next we want to validate with an independent publisher and add consent-based action checks.

### Suggested narration for the screen recording

“Our current runtime can still read Harbor Tours. But watch the older partner. Its tool registry crashes because this update declares a tool it already adds automatically. We can't upgrade a partner's browser. We can restore our previous network file. Now that same caller gets four tours. Developers can also select two network files, check their own tool registration across these runtimes and export the evidence for review.”

### Before submitting

Recheck the live demo before judging. Obtain an independent trial and record an entrant explaining the browser demo in under two minutes. Publish that video on YouTube and provide the link with screenshots. See [official rules](https://cognizant-agenticweb.devpost.com/rules). Include the upstream attribution and describe the team's work accurately.
