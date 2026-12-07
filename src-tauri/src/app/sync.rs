use std::sync::{Mutex, MutexGuard};

/// Locks a mutex and recovers the data if a previous holder panicked,
/// so one panic never blocks every later command.
pub trait LockExt<T> {
    fn lock_safe(&self) -> MutexGuard<'_, T>;
}

impl<T> LockExt<T> for Mutex<T> {
    fn lock_safe(&self) -> MutexGuard<'_, T> {
        self.lock().unwrap_or_else(|e| e.into_inner())
    }
}
