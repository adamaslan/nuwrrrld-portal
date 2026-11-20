# Followed-tickers gold set — human labeling sheet

Purpose: the weekly judge gate (`app/api/pipeline/followed-tickers-judge/route.ts`)
discards its scores when agreement with the gold set falls below 80%
(`GOLD_AGREEMENT_THRESHOLD`). The checked-in set has 3 seed entries; the gate
needs about 20 human-graded entries before it means anything. See
`docs/tickers-followed.md` follow-up item 6.

## Rules

- **A human grades every entry.** The grader must not be the model being
  evaluated, and must not be the model that wrote the verdict.
- Source each entry from a real resolved verdict (a `followed_ticker` council
  verdict), with its brief copied verbatim. Do not invent briefs or verdicts.
- Grade the five criteria in `JUDGE_CRITERIA` (`lib/eval-judge.ts`), 0 / 1 / 2 each:

| Criterion | 0 | 1 | 2 |
|---|---|---|---|
| grounding | cites nothing from the brief | cites loosely | cites a specific brief item with its number |
| falsifiability | no invalidation level | vague invalidation | a concrete price or condition that disproves the call |
| consistency | contradicts the brief's signal | partly consistent | consistent with signal and backtest |
| specificity | generic commentary that fits any ticker | some levels | concrete levels and timeframes |
| calibration | confidence unsupported by the evidence | roughly matched | confidence matches evidence strength |

- `goldTotal` = sum of the five scores, 0..10.
- Judge agreement is counted within ±1 of `goldTotal` (`GOLD_AGREEMENT_TOLERANCE`).
- Keep the set spread across excellent, mediocre and ungrounded verdicts.

## Worksheet (20 rows)

| # | Source verdict id | Ticker | grounding | falsifiability | consistency | specificity | calibration | goldTotal | Grader | Date |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 |  |  |  |  |  |  |  |  |  |  |
| 2 |  |  |  |  |  |  |  |  |  |  |
| 3 |  |  |  |  |  |  |  |  |  |  |
| 4 |  |  |  |  |  |  |  |  |  |  |
| 5 |  |  |  |  |  |  |  |  |  |  |
| 6 |  |  |  |  |  |  |  |  |  |  |
| 7 |  |  |  |  |  |  |  |  |  |  |
| 8 |  |  |  |  |  |  |  |  |  |  |
| 9 |  |  |  |  |  |  |  |  |  |  |
| 10 |  |  |  |  |  |  |  |  |  |  |
| 11 |  |  |  |  |  |  |  |  |  |  |
| 12 |  |  |  |  |  |  |  |  |  |  |
| 13 |  |  |  |  |  |  |  |  |  |  |
| 14 |  |  |  |  |  |  |  |  |  |  |
| 15 |  |  |  |  |  |  |  |  |  |  |
| 16 |  |  |  |  |  |  |  |  |  |  |
| 17 |  |  |  |  |  |  |  |  |  |  |
| 18 |  |  |  |  |  |  |  |  |  |  |
| 19 |  |  |  |  |  |  |  |  |  |  |
| 20 |  |  |  |  |  |  |  |  |  |  |

## Adding a graded entry

Append to `entries` in `__tests__/fixtures/followed-tickers-gold-set.json`:

```json
{
  "id": "gold-<bucket>-<nn>",
  "goldTotal": <0..10>,
  "brief": "<verbatim brief from the source verdict>",
  "verdict": { "outlook": "...", "because": "...", "invalidation": "...", "execution": "..." }
}
```

Then run the judge's unit tests and confirm `entries.length` reaches 20 before
enabling the gate's publish path. The seed entries stay as they are.

## Status

- Seed entries: 3 (hand-scored, from the original set).
- Human-graded entries toward 20: 0.
- Owner: [assign a human grader here].
