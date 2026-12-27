//! Ending things together at the app's exit (review of 2026-12-20, F13): each
//! on its own thread, so the exit waits for the longest, not for the sum.
//!
//! A thread that cannot be made (the process is out of them) panicked in
//! `std::thread::Scope::spawn`, on the main thread of the exit (review of
//! 2026-12-21, F-N4). Here such an item ends on the calling thread instead:
//! later, never lost.

use std::sync::Mutex;

/// Runs `end` for every item, each on its own thread, and returns once all
/// are done; an item whose thread cannot be made ends on this thread.
pub fn each<T: Send>(items: Vec<T>, end: impl Fn(T) + Sync) {
    each_with(items, end, |_| true);
}

/// Runs `first` on a thread of its own beside `then` on this one, and returns
/// once both are done; without a thread, `first` runs here after `then`.
pub fn beside(first: impl FnOnce() + Send, then: impl FnOnce()) {
    beside_with(first, then, true);
}

/// `each`, with whether item `i` may get a thread given: the tests run the
/// way without threads.
fn each_with<T: Send>(items: Vec<T>, end: impl Fn(T) + Sync, may_spawn: impl Fn(usize) -> bool) {
    let slots: Vec<Mutex<Option<T>>> = items
        .into_iter()
        .map(|item| Mutex::new(Some(item)))
        .collect();
    let end = &end;
    std::thread::scope(|scope| {
        for (i, slot) in slots.iter().enumerate() {
            // Shared references only: the closure is `Copy`, so a spawn that
            // fails leaves it here to run.
            let run = move || {
                let item = slot.lock().ok().and_then(|mut slot| slot.take());
                if let Some(item) = item {
                    end(item);
                }
            };
            let spawned =
                may_spawn(i) && std::thread::Builder::new().spawn_scoped(scope, run).is_ok();
            if !spawned {
                run();
            }
        }
    });
}

/// `beside`, with whether `first` may get a thread given, for the tests.
fn beside_with(first: impl FnOnce() + Send, then: impl FnOnce(), may_spawn: bool) {
    let slot = Mutex::new(Some(first));
    std::thread::scope(|scope| {
        let run = || {
            let first = slot.lock().ok().and_then(|mut slot| slot.take());
            if let Some(first) = first {
                first();
            }
        };
        let spawned = may_spawn && std::thread::Builder::new().spawn_scoped(scope, run).is_ok();
        then();
        if !spawned {
            run();
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::time::{Duration, Instant};

    #[test]
    fn every_item_ends_with_threads_and_together() {
        let ended = AtomicUsize::new(0);
        let started = Instant::now();
        each(vec![1u8, 2, 3, 4], |_| {
            std::thread::sleep(Duration::from_millis(200));
            ended.fetch_add(1, Ordering::SeqCst);
        });
        assert_eq!(ended.load(Ordering::SeqCst), 4);
        assert!(
            started.elapsed() < Duration::from_millis(700),
            "together, not one after the other"
        );
    }

    #[test]
    fn an_item_without_a_thread_ends_here_and_none_is_lost() {
        let ended = Mutex::new(Vec::new());
        each_with(
            vec![1u8, 2, 3],
            |item| ended.lock().unwrap().push(item),
            |i| i != 1,
        );
        let mut ended = ended.into_inner().unwrap();
        ended.sort();
        assert_eq!(ended, vec![1, 2, 3]);
        let alone = Mutex::new(Vec::new());
        each_with(
            vec![7u8, 8],
            |item| alone.lock().unwrap().push(item),
            |_| false,
        );
        assert_eq!(
            alone.into_inner().unwrap(),
            vec![7, 8],
            "no thread at all: each in turn, here"
        );
    }

    #[test]
    fn beside_runs_both_with_and_without_a_thread() {
        for may_spawn in [true, false] {
            let ran = Mutex::new(Vec::new());
            beside_with(
                || ran.lock().unwrap().push("first"),
                || ran.lock().unwrap().push("then"),
                may_spawn,
            );
            let mut ran = ran.into_inner().unwrap();
            ran.sort();
            assert_eq!(ran, vec!["first", "then"], "may_spawn = {may_spawn}");
        }
    }
}
