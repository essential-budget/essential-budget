use super::*;
use std::sync::{Arc, Barrier};

#[test]
fn releases_admission_on_completion_and_unwinding() {
    let slots = RequestSlots::default();
    let held: Vec<_> = (0..4).map(|_| slots.acquire().unwrap()).collect();
    assert!(slots.acquire().is_none());
    drop(held);
    assert!(std::panic::catch_unwind(|| {
        let _admission = slots.acquire().unwrap();
        panic!("synthetic unwind");
    })
    .is_err());
    let held: Vec<_> = (0..4).map(|_| slots.acquire().unwrap()).collect();
    assert!(slots.acquire().is_none());
    drop(held);
}

#[test]
fn bounds_simultaneous_native_handlers() {
    let slots = Arc::new(RequestSlots::default());
    let barrier = Arc::new(Barrier::new(13));
    let threads: Vec<_> = (0..12)
        .map(|_| {
            let slots = Arc::clone(&slots);
            let barrier = Arc::clone(&barrier);
            std::thread::spawn(move || {
                let admission = slots.acquire();
                barrier.wait();
                let admitted = admission.is_some();
                barrier.wait();
                admitted
            })
        })
        .collect();
    barrier.wait();
    assert!(slots.acquire().is_none());
    barrier.wait();
    assert_eq!(
        threads
            .into_iter()
            .map(|thread| usize::from(thread.join().unwrap()))
            .sum::<usize>(),
        4
    );
    let held: Vec<_> = (0..4).map(|_| slots.acquire().unwrap()).collect();
    assert!(slots.acquire().is_none());
    drop(held);
}
