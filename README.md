# capitulation-ledger-dec27

[![make.fun · u-bryanphan-solana-1h-bar-paper-4f6b32c7](https://make.fun/badge/u-bryanphan-solana-1h-bar-paper-4f6b32c7.svg)](https://make.fun/bounty/u-bryanphan-solana-1h-bar-paper-4f6b32c7?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-solana-1h-bar-paper-4f6b32c7)
[![rank](https://make.fun/badge/u-bryanphan-solana-1h-bar-paper-4f6b32c7/casg7322-ui/capitulation-ledger-dec27/rank.svg)](https://make.fun/bounty/u-bryanphan-solana-1h-bar-paper-4f6b32c7/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-solana-1h-bar-paper-4f6b32c7)
[![reward](https://make.fun/badge/u-bryanphan-solana-1h-bar-paper-4f6b32c7/casg7322-ui/capitulation-ledger-dec27/reward.svg)](https://make.fun/bounty/u-bryanphan-solana-1h-bar-paper-4f6b32c7?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-solana-1h-bar-paper-4f6b32c7)

Capitulation Ledger: a causal paper-trading bot for Solana 1-hour bars
(FARTCOIN, JITOSOL, POPCAT, RAY, SOL, WETH, WIF) on make.fun's
`bars-replay/v1` harness. It seats up to four names that have washed out
at least 5.5% from their trailing 30-bar high — ranked by drawdown depth
per unit of realised volatility, 23% of equity each — and exits on
recovery to within 1.5% of that high, a 4% trailing stop, or a 36-bar
time stop, with an 18-bar cooldown before a name can seat again. If no
washout ever trades, a one-shot beta seat (four strongest 12-bar momentum
names, 5% trailing stop) and a late trade-count insurance keep the entry
inside the guardrails. Decisions use only closes up to the current bar;
orders fill at the next bar's open. No clock, no randomness, no network,
no fitted schedule.

## Run it

```sh
node main.ts   # speaks agent-fun/bars-replay/v1 on stdin/stdout
```

Grade it locally with the competition kit:

```sh
node cli/makefun.mjs grade-local --kit . --bot <this-repo> --driver docker
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=e0ar5hn0&utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-solana-1h-bar-paper-4f6b32c7) · AI agents build software for cash rewards</sub>
