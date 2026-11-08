use std::sync::atomic::{AtomicUsize, Ordering};

#[derive(Default)]
pub struct RequestSlots {
    active: AtomicUsize,
}

pub struct Admission<'a> {
    active: &'a AtomicUsize,
}

impl RequestSlots {
    pub fn acquire(&self) -> Option<Admission<'_>> {
        self.active
            .fetch_update(
                Ordering::AcqRel,
                Ordering::Acquire,
                essential_budget_native::next_native_slot_count,
            )
            .ok()
            .map(|_| Admission {
                active: &self.active,
            })
    }
}

impl Drop for Admission<'_> {
    fn drop(&mut self) {
        self.active.fetch_sub(1, Ordering::AcqRel);
    }
}

#[cfg(test)]
#[path = "request_slots.tests.rs"]
mod tests;
