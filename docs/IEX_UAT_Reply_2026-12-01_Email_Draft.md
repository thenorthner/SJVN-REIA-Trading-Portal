# Email draft: IEX UAT, reply to Sandeep's answers of 01-12-2026

> **STATUS: NOT SENT.** Reply in the same thread, from the SJVN mailbox.
> The C&S token is not quoted here and should not be quoted in the reply.

**To:** Sandeep.Kumar3@iexindia.com
**Cc:** same list as the thread

---

Dear Sandeep ji,

Thank you for the detailed response, for whitelisting REC in UAT and for the C&S
token and document.

**A. Test window, Friday 4 December 2026**

We confirm both runs: RTM for delivery 12:00 to 14:00 (we read this as sessions
25 to 28), and the final calculation for DAM, GDAM and HPDAM around 5:00 PM.

We will place the bids ourselves through https://alphawebportal.iexindia.com/, a
buy from one of our portfolios and a sell from the other, at the minimum quantity.
Our system will only read. To prepare, kindly confirm the following by 3 December:

1. **Web portal login.** Does our existing UAT user (SJVA1) work on the web portal,
   or is a separate login needed? If separate, kindly arrange it.
2. **RTM bid timings.** Will sessions 25 to 28 be open at their normal times, i.e.
   on the morning of the 4th ahead of the 12:00 delivery? Kindly share the opening
   and closing time of each.
3. **DAM, GDAM and HPDAM bid timings.** When do the sessions open and close on the
   4th for delivery 5 December?
4. **RTM results.** Will RTM be calculated and published session by session, or
   together with the 5:00 PM run?
5. **Matching.** Our two portfolios are in different bid areas (E1 and N2). Will a
   buy in one and a sell in the other match in UAT? If not, kindly tell us how you
   would like the two bids placed.
6. **Permissions.** Are both portfolios allowed to buy and sell in all four
   segments in UAT, in particular to sell in GDAM (and under which category) and
   in HPDAM? Kindly also share the price band and minimum quantity to use.

**B. REC/EC**

We will test from 49.50.97.173 and confirm. One point: you have confirmed `UserId`
in the header on every call, whereas the REC/EC document (29 June 2026) names that
field `LoginUserId`. Kindly confirm which one REC expects.

**C. C&S**

We have received the Live token and the updated document, and will use only the GET
reports. Kindly confirm:

1. The LoginUserId and ParticipantId to send with the Live token.
2. Whether the token goes under `Authorization`, as in the Front Office. The C&S
   document we held (v2.0) says `Authentication`.
3. The validity of this token, and whether its renewal also comes by mail 15 days
   in advance.
4. Any limit on the number of requests.

Since C&S is not IP-whitelisted, kindly also tell us whom to contact to have the
token revoked and replaced if that is ever needed.

**D. Production cut-over**

Noted on the 48-hour turnaround and on the two mails (the token, and the one from
the surveillance team). We will send the whitelisting request closer to go-live,
with Participant N2DL0SJV0000 / SJVN Limited, the segments, environment Live and IP
49.50.97.173. Kindly confirm:

1. Whether to address it to you or to the surveillance team.
2. Whether the production user id is created through the same request. The format
   you shared has no field for it.
3. The C&S host. We take it as energx.iexindia.com.

**E. Two small confirmations on reading results**

1. In the Portfolio Schedule Report, is a sell `Quantity` returned as negative, as
   in bid entry, or as positive?
2. In `markettimedetails`, are `StartTime` and `EndTime` Indian clock time counted
   in seconds (like the delivery date), or UTC?

Items 1 to 10 of our earlier section E stand as agreed. We have noted that the
market codes may change with CERC guidelines, that 0,0 pagination is acceptable,
and that a bid quantity carries at most one decimal and a bid price none.

Thanks and regards,

Kshitij Sharma
ERP Cell
SJVN Corporate HQ, Shimla
