---
name: pause-resume
description: Write the pause document before a break (in-flight PRs, lane queues, first step on resume), or resume from the latest one. Use when the owner announces a pause or a new session picks the project up.
disable-model-invocation: true
---

If $ARGUMENTS is "pause":
1. List every open PR with its state: lane, head sha, Audit verdict, CI, and which integ it is waiting for.
2. List each lane's queue in priority order, and anything blocked on the owner (one line each).
3. Write **the first step on resume**: one concrete action, not "continue".
4. Save it as `docs/pause/<YYYY-MM-DD>.md`, commit with `[skip ci]`, and tell every lane to stop at a clean point.

If $ARGUMENTS is "resume":
1. Read the newest `docs/pause/*.md` and the standing decisions in memory.
2. Re-check each PR's state on GitHub; it may have changed.
3. Do the first step, then re-issue the lane queues.
