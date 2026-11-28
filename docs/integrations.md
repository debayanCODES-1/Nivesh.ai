# External integration notes

## Speech recognition

Wispr Flow's official product site is a dictation app and does not document a
server-side streaming API. `WisprFlowProvider` therefore fails explicitly.
The implemented live provider is Deepgram Nova-3 using the documented
`/v1/listen` WebSocket, interim results, 300 ms endpointing, and repeated
`keyterm` parameters. Verify current provider language coverage, costs, privacy
terms, and latency for Indian English/Hindi/Hinglish before production. A
local Whisper fallback is not yet implemented.

## DhanHQ

The adapter is based on the official
[DhanHQ Python client source](https://github.com/dhan-oss/DhanHQ-py), reviewed
for `/orders`, `/orders/{id}`, `/orders/external/{correlationId}`,
`/super/orders`, `/positions`, `/fundlimit`, `/marketfeed/ltp`, and the v2
WebSocket feed packet/subscription schema. It uses pooled async HTTP/2, stable
correlation IDs, explicit confirmation IDs, and order-status reconciliation
after a timed-out placement. A status that cannot be reconciled blocks retries.

`DhanAdapter` is not wired into the FastAPI confirmation endpoint. The app
rejects `TRADING_MODE=live` even with the acknowledgement flag. Trigger orders
are blocked because the parsed signal schema does not yet distinguish trigger
price from limit price. Super Order create/modify/cancel methods are isolated
in the adapter; validate current broker semantics and required order fields
before enabling them.

Market-feed credentials are read from process environment and remain in
memory. Optional WebSocket subscriptions can be configured with
`DHAN_ENABLE_MARKET_FEED=true`, `DHAN_CLIENT_ID`, `DHAN_ACCESS_TOKEN`, and
`DHAN_FEED_INSTRUMENTS=NSE_FNO:123,NSE_EQ:456`. Subscribe only to required
security IDs and verify account limits. The stream token appears in the
upstream WebSocket URL as required by the official client; the adapter never
logs that URL. Token issuance, refresh/rotation automation, KMS encryption,
and production credential storage are not implemented.

The official detailed instrument CSV headers used by the loader include
`EXCH_ID`, `SEGMENT`, `SECURITY_ID`, `UNDERLYING_SYMBOL`, `INSTRUMENT_TYPE`,
`LOT_SIZE`, `SM_EXPIRY_DATE`, `STRIKE_PRICE`, `OPTION_TYPE`, and
`SM_FREEZE_QTY`. Refresh the file daily from an authorized source and validate
its content before pointing `DHAN_INSTRUMENT_MASTER_PATH` at it.

## YouTube ingest

`yt-dlp --get-url` resolves an HTTP audio format and `ffmpeg` decodes to
16 kHz, mono, signed 16-bit PCM using low-buffer flags. The reader retries
boundedly on stalls/exit. This does not bypass YouTube's distribution delay or
guarantee a particular live-edge distance. Obtain creator consent and verify
the current platform terms before use.
