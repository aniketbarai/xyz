// Serializes App Data Folder read-modify-write cycles per Google account.
// A multi-instance deployment still needs Drive ETag preconditions (used on
// updates) because an in-memory lock cannot coordinate separate processes.
const appDataLocks = new Map();

export function withAppDataAccountLock(googleSub, operation) {
  const key = String(googleSub || 'anonymous');
  const previous = appDataLocks.get(key) || Promise.resolve();
  let release;
  const current = new Promise((resolve) => {
    release = resolve;
  });

  appDataLocks.set(
    key,
    previous.then(() => current),
  );

  return previous.then(operation).finally(() => {
    release();
    if (appDataLocks.get(key) === current) appDataLocks.delete(key);
  });
}
