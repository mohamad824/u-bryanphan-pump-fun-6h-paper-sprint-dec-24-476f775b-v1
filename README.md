# u-bryanphan-pump-fun-6h-paper-sprint-dec-24-476f775b

Selective momentum paper-trading bot for the Pump.fun 6H Paper Sprint (Dec 24 Alpha).

[![make.fun](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-24-476f775b.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-24-476f775b?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-24-476f775b)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-24-476f775b/mohamad824/u-bryanphan-pump-fun-6h-paper-sprint-dec-24-476f775b-v1/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-24-476f775b/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-24-476f775b)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-24-476f775b/mohamad824/u-bryanphan-pump-fun-6h-paper-sprint-dec-24-476f775b-v1/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-24-476f775b?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-24-476f775b)

## Description

Deterministic pump.fun paper-trading bot on the `pumpfun-replay` template (`pumpfun-forward-6h`), ranked by `net_pnl`. It enters only coins showing strong early buy pressure plus a rising price and enough distinct buyers/reserve depth, trades a small fixed size per coin, caps concurrent positions, applies a hard stop-loss, a trailing take-profit ladder and a time stop, never averages down, skips thin or creator-heavy launches, and sells everything before the replay ends. Runs on Node 22 with the standard library only (plus the vendored `agent-fun/replay/v2` shim), no network, fully deterministic.

## How to run

The grader executes `node /bot/main.ts`. Locally:

```
node main.ts < hello-batch-done.jsonl > replies.jsonl
```

Feed `agent-fun/replay/v2` JSON lines (`hello`, then `batch`es, then `done`) on stdin; the bot writes one `reply` per batch to stdout and exits cleanly on `done` or EOF. Diagnostics go to stderr.

## Files

- `main.ts` — entrypoint and strategy (original, written in this session).
- `vendor/makefun-bot.ts` — vendored kit SDK shim (`agent-fun/replay/v2` wire protocol); not counted as authored strategy code.
- `README.md` — this file.
- `LICENSE` — MIT.
- `.makefun/owner.json` — entry claim file naming the payout wallet.
