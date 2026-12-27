use std::sync::OnceLock;

/// the rule as before (the control): BOMB_SAVE_OFF=1
pub(crate) fn off() -> bool {
    static OFF: OnceLock<bool> = OnceLock::new();
    *OFF.get_or_init(|| std::env::var("BOMB_SAVE_OFF").as_deref() == Ok("1"))
}
/// the window as before, for the control
pub(crate) const OLD_PASS: u32 = 48;
