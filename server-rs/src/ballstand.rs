
#[cfg(test)]
thread_local! {
    /// the tests' control: the early hit off (feel 6 otherwise as built)
    pub static TRY_OFF: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}
/// the early hit for two players' balls (always, but in a test's control)
#[inline]
pub fn early() -> bool {
    #[cfg(test)]
    if TRY_OFF.with(|c| c.get()) {
        return false;
    }
    true
}
