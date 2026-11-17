# Decisions to settle

These questions are pending user answers. Values below are proposals, not approved product behavior.

1. **Activation:** fixed weekly schedule, manual timed focus sessions, or both? For a schedule, specify days/hours/timezone. Do not infer actual work hours from examples. The user timezone is America/New_York unless they specify otherwise.
2. **Quota reset:** three grants per calendar day or per work period? The user has accepted losing counters and active grants on restart/reload; reset cadence during normal operation is still open.
3. **Grant length:** ten minutes, fifteen minutes, or until period end? Each grant unlocks one service across all tabs; any timed grant is capped at period end.
4. **First service list:** YouTube is definite. Confirm whether to start with only YouTube or include more named sites. Related playback/API hosts must be covered without broadly intercepting Google services.
5. **Interception:** proposed: install/trust one local CA and decrypt only configured service hosts, permitting custom HTTPS block pages. Unlisted sites stay encrypted end-to-end through tunnels. Confirm this scope before certificate installation.
6. **Expiry behavior:** proposed v1: block subsequent network requests; no exact cutoff of streams already underway or media already buffered. Is that sufficient? Hard stream termination adds implementation/testing work.
7. **Startup:** proposed v1: manual launch and manual installation/restore commands, no login agent. Should proxy settings be enabled only for a session, or left configured while the process is always running? Stopping the process while the proxy remains configured causes browsing errors.

Interview in small rounds: settle activation/quota/duration first, then service/interception/expiry/startup. Record user answers directly in the spec and remove resolved questions here; do not accumulate historical alternatives.
