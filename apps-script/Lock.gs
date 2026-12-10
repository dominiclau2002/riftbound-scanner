// Lock: only one Apps Script execution writes at a time (invariant 6).

// Runs fn under the script lock and returns fn's result.
// If the lock is not free within waitMs (default 20 s), logs a warning and
// returns { ok: false, reason: 'busy' }. The lock is always released.
function withLock(name, fn, waitMs) {
  var ms = (waitMs === undefined || waitMs === null) ? 20000 : waitMs;
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(ms)) {
    Log.warn('lock', name + ': busy, lock not acquired within ' + ms + ' ms');
    return { ok: false, reason: 'busy' };
  }
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

// Acceptance check helpers. Run checkLockHold in one editor tab, then within
// 60 s run checkLockTry in another. checkLockTry should log "busy".
function checkLockHold() {
  var result = withLock('checkLockHold', function () {
    Log.info('lock', 'checkLockHold: holding the lock for 60 s');
    Utilities.sleep(60000);
    return { ok: true };
  }, 1000);
  Log.info('lock', 'checkLockHold result: ' + JSON.stringify(result));
}

function checkLockTry() {
  var result = withLock('checkLockTry', function () { return { ok: true }; }, 2000);
  Log.info('lock', 'checkLockTry result: ' + JSON.stringify(result));
}
