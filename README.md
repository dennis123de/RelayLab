# RelayLab

**Will this release break a partner's workflow?**

RelayLab is a proposed open-source release testing tool for browser agents. Developers describe a task, run it against two versions of collaborating websites and compare the evidence. A green tool status alone cannot establish that the requested action happened.

## The prototype

We reproduced [Cognizant issue 245](https://github.com/cognizant-ai-labs/agentic-web/issues/245) using Tidewhistle Guesthouse and Marrow Point Harbor Tours. The guesthouse asks the tours website for its current information. We exercised the real browser runtimes and partner action in headless Chrome with two local HTTP servers and a scripted model router.

| Caller runtime | Earlier partner network | Rebuilt partner network |
| --- | --- | --- |
| November 21 | Pass | Duplicate website tool |
| Updated | Pass | Pass |

The failed call had a trace status of **ok** but no action receipt. The updated caller restored the read and returned ten page facts. The two individual site checks passed locally with the live provider request skipped.

[Browser comparison](proof/comparison.json) · [Tool registration matrix](proof/results.json) · [Project backlog](https://github.com/dennis123de/RelayLab/issues)

## Reproduce on Windows

Use Node 24, Git, tar and Chrome. Run the following from the repository root with loopback ports 8080, 8081, 8791 and 9782 available. Use only synthetic data.

```powershell
cd proof
git clone --no-checkout https://github.com/cognizant-ai-labs/agentic-web.git upstream
node reproduce.mjs
node browser.mjs
```

The browser script prints a fresh browser-<timestamp> folder and runs compare.mjs automatically. Inspect comparison.json there. The expected regression is one failed pairing and three successful pairings. The original captured results in this repository are reference evidence.

To repeat the optional standalone checks, extract the official checker first and pass the generated folder name.

```powershell
git -C upstream archive -o ../lab.tar 7d00d2b conformance skills/agentify-website
mkdir lab
tar -xf lab.tar -C lab
$run = Get-ChildItem -Directory -Filter 'browser-*' | Sort-Object Name -Descending | Select-Object -First 1
node check-alone.mjs $run.FullName
```

## Scope and attribution

The prototype reuses [Cognizant's Chrome linking harness](https://github.com/cognizant-ai-labs/agentic-web/tree/7d00d2b/tests/linking), selecting its C9 read scenario in an extracted copy. Cognizant supplied the runtime fix. RelayLab orchestrates the version comparisons and independently checks receipts, partner requests and the returned result.

The prototype is specific to Harbor Tours. It has no general-purpose scenario engine, hosted service or live model evaluation yet. Keep raw traces local. The first milestone is a reusable verifier with three regression cases.

## Roadmap

- Make the Chrome reproduction portable
- Define the workflow scenario format
- Build the cross-origin browser runner
- Verify outcomes independently of agent status
- Build the release matrix and regression classifier
- Prove three failure scenarios and their fixes
- Add failure replay and evidence-based diagnosis
- Protect test environments and sanitize exports
- Package a CLI and CI release check
- Publish a conforming RelayLab agentic website
- Design the interactive release comparison
- Export a shareable reproduction report
- Separate live model evaluations from deterministic replay
- Deploy and validate the public demo
- Validate developer usefulness and publish benchmarks
- Prepare the open-source release and Devpost submission
