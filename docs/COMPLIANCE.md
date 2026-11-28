# Compliance questions for qualified counsel

This project is not legal advice and does not claim regulatory compliance.
Keep live trading disabled until all applicable questions have written answers
from qualified Indian securities counsel and the broker.

- Does the current SEBI retail algorithmic/API framework apply to this
  user-confirmed workflow, and what approvals, controls, registration, or audit
  records are required?
- Does Dhan require broker approval for a third-party application to place
  orders on a user's behalf? Which API scopes and IP restrictions are permitted?
- Could stream transcription, trade-signal formatting, or presentation of the
  signal be considered investment advice, a recommendation, or finfluencer
  activity under applicable rules?
- Do user-configured screeners, technical indicators, option analytics, and
  rule-triggered alerts remain outside research analyst/investment adviser
  registration requirements, or do their presentation, defaults, marketing, or
  personalization change that analysis?
- What approvals and controls apply to third-party API order placement,
  including basket orders, conditional orders, chart-originated orders, and
  automated notification/alert workflows?
- What market-data licenses or exchange/vendor permissions are required for
  real-time and delayed quotes, depth, candles, option-chain data, derived
  analytics, caching, multi-device display, alerts, exports, and screenshots?
  Which user/account entitlements must be checked before displaying each field?
- What consent is required from the livestream creator and participants, and
  what does the current YouTube Terms of Service permit for stream ingest,
  processing, storage, and display?
- Which licenses and attribution terms apply to fundamentals, company
  announcements, news, global cues, FII/DII data, and public holiday/session
  calendars? Are derived datasets, notifications, and historical storage
  covered?
- What notices, lawful basis, retention periods, security controls, deletion
  procedures, and processor agreements are required under India's DPDP Act and
  other privacy laws for audio, transcripts, account identifiers, and audit
  events?
- Are cross-border transfers to an ASR provider permitted for the chosen
  account and data categories?
- What disclosures, suitability restrictions, and recordkeeping obligations
  apply to paper and live order workflows?
- What incident-response, complaint, and error-correction obligations apply
  when a transcript is inaccurate or an order is rejected/partially filled?
- What tax-reporting or record-retention limitations must be disclosed for
  realized-P&L exports and journal/report features so they are not represented
  as tax advice?

## Release gate

Do not enable real-money mode based only on this checklist. Obtain written
legal/broker review, verify all provider contracts and data-processing terms,
complete security review, load an authenticated instrument master and live
market feed, and pass the configured replay accuracy threshold before any live
adapter can be enabled.
