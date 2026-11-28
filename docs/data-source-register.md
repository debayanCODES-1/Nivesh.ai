# Data-source and license register

This is a pre-implementation register, not evidence that any source is licensed
for redistribution. Record current contract terms, technical documentation,
approved products, and counsel review before enabling a source in a user-facing
surface. An unresolved row is a no-go for the affected data or feature.

| Dataset / purpose | Candidate source | Current status | Rights and technical checks before use |
|---|---|---|---|
| Account orders, trades, positions, holdings, funds | DhanHQ v2, per-user authorized account | Existing adapter covers only selected endpoints; app execution is paper-only | Confirm current API docs, scopes, account ownership, quotas, IP rules, third-party app approval, persistence, and permitted display. |
| Real-time quotes, depth, option chain | DhanHQ market feed if user/account entitlement permits; otherwise an authorized exchange data vendor | Not approved for multi-user redistribution | Verify real-time entitlement, device/user limits, depth and derivatives coverage, cache/derived-data rights, latency classification, and export/screenshot restrictions. |
| Historical candles and tick aggregates | Broker historical API or separately licensed vendor | No production source selected | Verify history depth, adjustment policy, interval availability, storage/retention, replay/backtest use, and derived aggregate rights. |
| Instrument master and contract metadata | Official broker/exchange-published files under applicable terms | Existing CSV loader supports a Dhan-shaped master; refresh and rights policy are not operationalized | Verify authoritative URL, schema/version, refresh schedule, redistribution/use rights, expiry/lot/freeze fields, and malformed-file handling. |
| NSE/BSE holidays, special sessions, early closes | Official exchange notices/calendars | No automated feed selected | Verify authoritative publication, update process, coverage of special sessions, archival/versioning, and permission to cache/display. Never synthesize missing dates. |
| Fundamentals, corporate actions, results | Company/exchange filings or a licensed data provider | No provider selected | Verify coverage, normalization, update latency, redistribution, display attribution, and historical retention. |
| News and global cues | Contracted news/market-data provider or RSS feeds whose terms allow the intended use | No provider selected | Verify content, display snippets, deep links, caching, alerts, attribution, and derived-text restrictions. Omit unsupported widgets. |
| Breadth, 52-week data, FII/DII flows | Licensed provider or documented exchange publication | No provider selected | Verify timestamp, completeness, definitions, entitlements, redistribution and derived analytics rights. |
| Streaming speech recognition | Deepgram streaming adapter; Wispr Flow only if a supported developer API becomes documented | Deepgram adapter exists; language/data-processing review pending. Wispr Flow streaming contract unavailable. | Verify Hindi/Hinglish accuracy, service region, retention/training policy, processor terms, cost, reconnect semantics, and measured latency. |
| Push, email, Telegram, SMS/WhatsApp | Provider adapters selected per channel | No production providers selected | Verify user consent, provider terms, data processing, rate limits, delivery receipts, retention, and critical-alert behavior. |

## Required record for each approved source

Before activation, add the source owner and reviewer; exact product/contract
version and review date; data fields and entitlement mechanism; real-time or
delayed classification; permitted user groups and UI surfaces; caching,
retention, derived-data, export, and deletion rules; attribution requirements;
refresh and outage behavior; and a link to the approved primary documentation
or contract. Re-review on contract, API, or product changes.
