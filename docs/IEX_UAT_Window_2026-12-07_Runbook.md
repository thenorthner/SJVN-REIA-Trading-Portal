# IEX UAT window, Monday 7 December 2026 (or Tuesday 8th)

**Moved.** IEX could not run the calculation on Friday 4 December (Sandeep, mail
and call, 4-Dec 11:57). Testing is on Monday 7th or Tuesday 8th; all else stays.
Confirm the day with IEX before bidding. Below, D is the testing day.

**Done on Monday 7 December.** The SJV01 portal password had expired, so IEX said
to bid through the API. All eight bids were placed with `tools/iex-window/iex-order.mjs`
at 11:00 to 11:02, and every one was accepted: RTM for 7-Dec, DAM, GDAM (sell type
Hydro) and HPDAM for 8-Dec, 12:00 to 14:00, 0.1 MW a block, buy on E1BR0SJV0001,
sell on N1NJ0SJV0002, price 0 to 10,000. `iex-window.mjs --watch=10` captured the
results. REC takes the `LoginUserId` header (`UserId` gives 401).

IEX clear Alpha by hand, so a missed window means asking again. The aim for the
day is to keep every raw answer; parsing can be corrected afterwards.

| Segment | Delivery | Bidding | IEX run it |
|---|---|---|---|
| RTM | D, 12:00 to 14:00 (sessions 25 to 28) | advance bids allowed, on D-1 or D | session by session |
| DAM, GDAM, HPDAM | D+1 | D, 10:00 to 17:00 (UAT) | D, after 17:00 |

What IEX confirmed on 4 December:

- **Portal login is separate:** user **SJV01** at https://alphawebportal.iexindia.com/,
  participant N2DL0SJV0000 as before. Portal questions go to Kunal Bhat (IEX).
  If the portal is not available, bid through the API with `iex-order.mjs` (below).
- A buy from E1 and a sell from the other portfolio (N1NJ0SJV0002) is fine; they will match.
- Both portfolios have limits in all four segments.
- **Price band:** DAM, GDAM and RTM Rs 0 to 10,000/MWh; HPDAM Rs 0 to 20,000/MWh.
  Minimum quantity was not stated: use 0.1 MW unless the portal refuses it.
- The schedule report gives a **sell as a positive** quantity.
- `markettimedetails` StartTime/EndTime: IEX wrote "UTC", but the window showed
  the clock **as sent is Indian time** (RTM session 25 closed 11:00, DAM 10:00-22:00).
  `start_ist` reads it as sent; do not add 5:30.

## Before the day

1. **Sign in once at https://alphawebportal.iexindia.com/ as SJV01.** If the password
   has not come, ask Kunal Bhat.
2. **Protect the server's prices.** If IEX is switched on there and the new code is
   not deployed by D, 14:00, set `market_forecast_auto_refresh` to `false` in
   Masters. The old code's 14:30 job would file Alpha's test prices as observed
   market prices, on D and again on D+1. With the new code this needs nothing.
3. **Dry run.** Copy `tools/iex-window/iex-window.mjs` beside the deployed app
   (no install needed) and, on the server:

   ```powershell
   cd "D:\WebApplications\REIA Commercial\sjvn-deploy"
   ```
   ```powershell
   node iex-window.mjs
   ```

   About 55 reads in half a minute, and it places nothing. Check that REC answers
   (it tries both user headers), that both our portfolios are named, and that
   `markettimedetails` times read as Indian time without adding 5:30. If it says the token is missing,
   the token is in Masters: set IEX_API_TOKEN, IEX_LOGIN_USER_ID and
   IEX_PARTICIPANT_ID for that PowerShell window only.
4. **C&S token.** Put it in the server's `backend\.env` as `IEX_CNS_API_TOKEN`.
   It is a production token and works from any machine, so not in git, not in a
   chat, not in Masters. Header is `Authorization`; ParticipantId N2DL0SJV0000;
   valid six months; host energx.iexindia.com. To revoke it: Kunal Bhat or Kapil Saini.

## On the day

Bids go in through the portal, or through the API from the server (UAT only;
a dry run unless `--send`; output saved to `iex-order-uat-*.json`):

```powershell
node iex-order.mjs --env="..\sjvn-deploy\backend\.env" --only=RTM --send
```
```powershell
node iex-order.mjs --env="..\sjvn-deploy\backend\.env" --only=DAM,GDAM,HPDAM --send
```

Quantity has at most one decimal (0.1 MW),
price none (Rs/MWh). The buy price must be at or above the sell price. Note the
portfolio, side, block, quantity and price of each, since that list is the answer key.

| When | What |
|---|---|
| D-1 or D morning | RTM advance bids for D, sessions 25 to 28 (12:00 to 14:00): buy on E1, sell on N1 |
| D, 10:00 | Start `node iex-window.mjs --watch=10` and leave it running |
| D, 10:00 to 17:00 | DAM, GDAM and HPDAM bids for delivery D+1 |
| after each step | Our bids appear on the screen: IEX Integration, Our bids at IEX |
| after each RTM session | RTM results, published session by session. Watch `publishinfo` |
| after 17:00 | IEX run the day-ahead calculation |
| after FINAL | One more pass, then stop. Do it the same evening: after midnight the day-ahead segments list D+2 |

If midnight passes first: `node iex-window.mjs --only=DAM,GDAM,HPDAM --date=<D+1, e.g. 2026-12-08>`.

## After

Bring the `iex-capture-*.json` and `iex-order-uat-*.json` files back (they hold our bids; they are in
`.gitignore`). What they settle:

- MW and Rs/kWh against the answer key, in all four segments
- that a sell comes back positive in the schedule report (IEX says so)
- market times: settled 7-Dec, the clock as sent is Indian time
- GDAM's quantities under `ScheduletypeDetails`
- which user header REC takes (still unanswered: UserId or LoginUserId)
- what `TotalExecutedQty` in the bid book is scaled by (assumed: the trade factor)

## What changed in the code on 4 December

- **Sell sign.** The schedule report gives a sell as positive, so it cannot say which
  side a portfolio cleared. Sync result now refuses a bid when the same portfolio has
  a bid on the other side over the same time, and asks for it by hand.
- **Market times** carry `start_ist` / `end_ist` (the clock as sent).
- **C&S** sends only `Authorization`; the retry under `Authentication` is gone.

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

## What 7 December showed

- "Request Submitted Successfully" only means IEX took the request. Read the bid
  book (`OrderStatus`, `Error`) or the trade portal before believing a bid is in.
- N1NJ0SJV0002 was not enabled for DAM, G-DAM and RTM until Kunal set it (15:05).
  HPDAM sells still need its NOAR mapping (mail sent 7-Dec).
- HPDAM wants the price ladder to reach its UpperDPR, 20,000 ("Incorrect Higher Price").
- An RTM request carries all its sessions: one closed session rejects it and the
  rest are cancelled. RTM session N closes an hour before delivery.
- IEX ran RTM sessions only up to about 16:15 delivery; later bids were
  "System Cancelled" at 22:29. DAM, G-DAM and HPDAM for 8-Dec published nothing:
  no calculation was run.
- Results scale by the Asset Master trade decimals (100): price 502698 = Rs 5026.98/MWh,
  quantity 10 = 0.1 MW. Our parsers read the real bodies' field names correctly.
