**Title:** `DeviceCapabilities.test.ts`' "starts a later boot corrected" fails now and then in the full `yarn test`

Status: open
Category: Tooling (`yarn test`)
Found: 2026-12-01, p399 Phase 1 (the Stop hook's `yarn test`, on `p399-text-showcase`, whose changes are app scene files only)
Our workaround: run `yarn test` again; a pass is the result.

## What happens

In one full `yarn test` run out of four on the PC (WSL2), the observed windows' test "starts a
later boot corrected, and a new measuring drops the windows"
(`src/_engine/kernel/deviceCapabilities/DeviceCapabilities.test.ts`, about line 551) failed at its
first expectation:

```
AssertionError: expected { reportVersion: 2, …(5) } to match object { fromCache: true, …(2) }
 ❯ src/_engine/kernel/deviceCapabilities/DeviceCapabilities.test.ts:558:20
```

So the second boot's `runDeviceCapabilityCheckAsync()` didn't take the report the first boot's
observed window stored: it measured again (`fromCache` false). The file passed five runs out of
five alone, and the full suite passed before and after.

## Where to look

The stored report is taken only when everything in `DeviceCapabilities.ts`' stored-report check
matches (the report version, the fingerprint, `measuredAt`, the measurements, a benchmark when
one is wanted, and an age from 0 to `maxAgeDays`). One of them differs between the window's write
and the second boot's read under the full suite's load: the window's write may still be pending
when the second module loads, or `measuredAt` is later than the read's `Date.now()` (an age below
0 is refused). The test doesn't fake `Date`, unlike the age tests around line 215.
