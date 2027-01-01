# Independent developer trial

Use a fresh Chrome window without saved credentials. Do not enter production keys or private data. Record your Chrome version, the commit or deployment and elapsed time. No sign-in is needed.

1. Open https://relaylab-d123.vercel.app/ and run the comparison without reading the answer key.
2. Identify which runtime loses access and explain the first difference you see. Which release should the publisher use?
3. Choose How it works, download both samples and compare them through Import releases. Explain what this test proves.
4. Export JSON and try the replay command in DEVELOPERS.md from a clean checkout. Note the exit code.
5. Share only a redacted summary with the project owner. Include completion time, unexpected verdicts, steps that required help and whether you would use this before publishing.

Maintainer scoring guide: look for 2e60b89, duplicate website tool, restoring the previous file, registration-only scope for imports and exit 1 with matching replay. Record incomplete attempts as well as successes. Do not count maintainers, automated tests or synthetic data as independent feedback.

## Results

No independent participants recorded yet. Report sample size, completion rate, median completion time, incorrect release decisions, replay mismatches and one concrete change made from feedback.