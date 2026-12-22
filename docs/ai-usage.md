# How AI was used

**In building it.** The code, tests and documents were written with Claude Code (Claude Opus 5.6), directed by the project owner.

**Earlier work consulted.** Another entry to the same brief was available while this was built. Its README, evaluation report and deployment settings were read for context, and its 220 extra test conversations were used once as a blind check and then to find gaps. Its application source code was not opened, and none of its code, text or data is in this repository. This project uses a different language, storage model and architecture.

**In the product.** Claude labels messages the rules cannot read, if an API key is set. It never writes to customers and cannot approve a change. See [architecture.md](architecture.md).

**Checked by running it:** the test suite, the evaluation, the test hooks against the live TMS sandbox, and the pages in Chrome. **Not checked:** the real model API, a hosted deployment, the Docker image, and the Hindi and Tamil wording by a native speaker.
