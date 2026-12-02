# IEX UAT window, Friday 4 December 2026

IEX clear Alpha by hand, so a missed window means asking again. The aim for the
day is to keep every raw answer; parsing can be corrected afterwards.

| Segment | Delivery | IEX run it |
|---|---|---|
| RTM | 4 Dec, 12:00 to 14:00 (sessions 25 to 28) | time not stated |
| DAM, GDAM, HPDAM | 5 Dec (T+1) | 4 Dec, around 17:00 |

## Before the day

1. **Send the reply** (`docs/IEX_UAT_Reply_2026-12-01_Email_Draft.md`). The bid
   timings and the portal login are the two answers the day cannot do without.
2. **Sign in once at https://alphawebportal.iexindia.com/** to see that it works.
3. **Protect the server's prices.** If IEX is switched on there and the new code is
   not deployed by 4 December, 14:00, set `market_forecast_auto_refresh` to `false`
   in Masters. The old code's 14:30 job would file Alpha's test prices as observed
   market prices, on the 4th and again on the 5th.
   With the new code this needs nothing.
4. **Dry run.** Copy `tools/iex-window/iex-window.mjs` beside the deployed app
   (no install needed) and, on the server:

   ```powershell
   cd "D:\WebApplications\REIA Commercial\sjvn-deploy"
   ```
   ```powershell
   node iex-window.mjs
   ```

   About 55 reads in half a minute, and it places nothing. Check that REC answers
   (it tries both user headers), that both our portfolios are named, and which
   columns `markettimedetails` fills. If it says the token is missing, the token is
   in Masters: set IEX_API_TOKEN, IEX_LOGIN_USER_ID and IEX_PARTICIPANT_ID for that
   PowerShell window only.
5. **C&S token.** Put it in the server's `backend\.env` as `IEX_CNS_API_TOKEN`.
   It is a production token and works from any machine, so not in git, not in a
   chat, not in Masters. Save the updated C&S document in `docs/`.

## On the day

Bids go in through the portal, by SJVN. Quantity has at most one decimal (0.1 MW),
price none (Rs/MWh). The buy price must be at or above the sell price. Note the
portfolio, side, block, quantity and price of each, since that list is the answer key.

| When | What |
|---|---|
| 10:00 | Start `node iex-window.mjs --watch=10` and leave it running |
| before each RTM gate | RTM bids. At the normal gate, one hour before delivery: 11:00, 11:30, 12:00, 12:30. IEX to confirm |
| before DAM closes | DAM, GDAM and HPDAM bids for delivery 5 December. IEX to confirm |
| after each step | Our bids appear on the screen: IEX Integration, Our bids at IEX |
| about 17:00 | IEX run the final calculation. Watch for `publishinfo` |
| after FINAL | One more pass, then stop. Do it the same evening: after midnight the day-ahead segments list 6 December |

If midnight passes first: `node iex-window.mjs --only=DAM,GDAM,HPDAM --date=2026-12-05`.

## After

Bring the `iex-capture-*.json` files back (they hold our bids; they are in
`.gitignore`). What they settle:

- MW and Rs/kWh against the answer key, in all four segments
- the sign of a sell quantity in the schedule report
- whether times are Indian clock or UTC
- GDAM's quantities under `ScheduletypeDetails`
- which user header REC takes
- what `TotalExecutedQty` in the bid book is scaled by (assumed: the trade factor)

## What changed in the code on 1 December

- **UAT results are never kept as fact.** No Alpha price reaches market rates (price
  forecasts and DSM charges read it), and no Alpha result reaches a bid.
- **Sync result** matched report rows to a bid by position, across portfolios and
  areas, and rejected the bid when nothing was published yet. It now matches by
  portfolio and time, wants a final published run, and refuses what it cannot tell.
- **GDAM** quantities are read from where GDAM puts them; they would have read 0 MW.
- **C&S** has its own environment and token; it was tied to the Front Office's, which
  would have pointed the Live token at the UAT host.
- **New, read-only:** our bids, our trades, the market timetable, and the capture tool.
- RTM session in the IEX bid book report is the half-hour number (12:00 is 25), not the hour.

Not done: bid submission, the C&S client (waiting for the updated document), and
refusing at entry a bid IEX would refuse (more than one decimal of MW, any decimal of
Rs/MWh). The last belongs with submission.
