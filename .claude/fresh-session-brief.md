# Fresh-session brief: fit planned nwf_* DynamoDB tables into the always-free pool

Work ONLY in /Users/adamaslan/code/.worktrees/nuwrrrld-portal/dynamo-capacity-20261119. Do not touch any other repo or worktree.

Goal: make the planned nwf_* DynamoDB tables fit the always-free pool (25 RCU / 25 WCU).
Stop when: the CAPACITY map in deploy/modal-backend/nuwrrrld/dynamo.py sizes nwf_pipeline_data 4/4, nwf_market_cache 2/2 and nwf_locks 1/1; the provision_dynamo docstring and the dynamo.py header comment say the same; modal-backend unit tests pass; and a PR is open that links homebase PR #133. Do not merge. Ask the owner only if a blocker appears.
Handoff count: 1
Max handoffs: 10

## State
- Owner choice (2026-11-19): fit spare units. Added 7 RCU and 7 WCU gives 25/25 total, no headroom.
- Measured 2026-11-19, read-only: six nwf_* tables exist, provisioned, 18 RCU / 18 WCU total (job_locks 2/2, live_prices 5/5, llm_cache 3/3, news_cursor 1/1, rate_budget 4/4, seen 3/3). Free pool = 18,600 unit-hours/month per meter.
- origin/main CAPACITY today: pipeline 10/12, live 6/5, cache 4/3, locks 2/1. Missing in AWS: nwf_pipeline_data, nwf_market_cache, nwf_locks. At current sizes provision_dynamo gives 34/34, 9 over.
- Homebase PR #133 (docs/nwf-aws-free-tier-20261119 to feat/portfolio-resume-docs, head e9382e1) holds the doc docs/nwf-aws-free-tier-2026-11-19.md, section 5 item 3 and section 6.
- This worktree: branch fix/dynamo-capacity-fit-free-tier-20261119 from origin/main d651907. Clean.

## Negative knowledge
- Do not run provision_dynamo, or any create/update/delete-table, from here. Code change only. Tests must not touch AWS.
- Do not delete nwf_rate_budget. Shrinking it is a separate owner decision.
- Do not change the AWS plan. The Free plan closure date is UNVERIFIED (get-account-plan-state returns "Missing data"). Upgrading is irreversible and owner-only.
- Data-transfer allowance conflicts on the AWS DynamoDB page (1 GB vs 100 GB). Unverified. Not needed for this change.
- The main portal checkout ~/code/nuwrrrld-portal is on feat/deluxe-nulogdash-report with an uncommitted docs/wiki-portal/log.md and an unpushed wiki commit. Foreign. Do not touch.

## Limits
Stage by explicit path. Never commit .claude/fresh-session-brief.md. One push per batch. Portal PR: wiki ingest into docs/wiki-portal/ with the central log line at ~/code/homebase/wiki-logs/portal/log.md (append only). Cross-model rule: record author, reviewer and merger in the PR body; reviewer not assigned yet; author does not merge.

## Next step
Read deploy/modal-backend/nuwrrrld/dynamo.py (CAPACITY, near line 38) and provision_dynamo (deploy/modal-backend/modal_app.py, near line 412). Edit CAPACITY and the two docstrings. Run the modal-backend tests. Then open the PR.

Predecessor: orca_session_id:a6bdd1bc-50cf-4df7-a749-3a960aae6f48
