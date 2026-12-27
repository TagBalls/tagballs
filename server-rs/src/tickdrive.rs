
/// the tick driver's token: one, made here and moved into `net::serve`
pub(crate) struct Tick(());

/// the server's one tick driver: `net::serve`, given the token only it holds
pub(crate) fn serve(port: u16, trace: &str, shapes: &str) {
    crate::net::serve(Tick(()), port, trace, shapes)
}

