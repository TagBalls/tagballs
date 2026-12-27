//! (test build only, `--cfg tb_test_acts`: declared by one cfg'd line at the end of server-rs/src/script.rs, so it sees
//! the VM's globals) the globals by their Debug (`vm.globals` on a TypeScript keep): test_room_modes/scriptroom.rs.
use super::*;

pub(crate) fn globals(vm: &Vm) -> String {
    format!("{:?}", vm.globals)
}
