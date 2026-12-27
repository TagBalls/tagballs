//! botFlags.ts BOT_FLAGS: the switches as the game has them (benches set the TypeScript ones; the game never does). Checked against
//! the TypeScript values by brain_rs/w3check.rs.

/// botFlags.ts BOT_FLAGS
#[derive(Clone, Copy, Debug)]
pub struct BotFlags {
    pub gatetime: bool,
    pub jukebounce: bool,
    pub jukelook: bool,
    pub predictwall: bool,
    pub pugrab: bool,
    pub spikegap: bool,
    pub openroute: bool,
    pub nfspike: bool,
    pub intercept: bool,
    pub interceptctf: bool,
    pub padline: bool,
    pub padroute: bool,
    pub grabescape: bool,
    pub routecut: bool,
    pub nfsack: bool,
    pub readroute: bool,
    pub nfbutton: bool,
    pub gatehold: bool,
    pub gatefear: bool,
    pub nfcut: bool,
    pub cutspread: bool,
    pub readelite: bool,
    pub readsafe: bool,
    pub follow0: bool,
    pub gatespot: bool,
    pub portaleta: bool,
    pub cutportal: bool,
    pub portalguide: bool,
    pub nfshade: bool,
    pub nfback: bool,
    pub nfgiveway: bool,
    pub clearcap: bool,
    pub nfhandoff: bool,
    pub capsure: bool,
    pub timeroute: bool,
    pub readtime: bool,
    pub puteam: bool,
    pub plancap: bool,
    pub readahead: bool,
    pub markearly: bool,
    pub padblock: bool,
    pub antisit: bool,
    pub chaserace: bool,
    /// defense.rs: a chaser cuts their carrier off on its way home instead of trailing it (off until a ladder win)
    pub defcut: bool,
    /// defense.rs, team.rs: the regrab spot kept with both flags out, one bot to their flag with ours out (off)
    pub defregrab: bool,
    pub flagoutgrab: bool,
    pub spread: bool,
    pub spawnfear: bool,
    pub reghyst: bool,
    pub puway: bool,
    pub eggform: bool,
    pub eggbank: bool,
    pub puhunt: bool,
    pub puyield: bool,
    pub bankline: bool,
    pub commit: bool,
    pub commitjuke: bool,
    pub linebrake: bool,
    pub gatesack: bool,
}
pub const BOT_FLAGS: BotFlags = BotFlags {
    gatetime: true,
    jukebounce: true,
    jukelook: true,
    predictwall: true,
    pugrab: true,
    spikegap: false,
    openroute: true,
    nfspike: true,
    intercept: true,
    interceptctf: false,
    padline: true,
    padroute: false,
    grabescape: false,
    routecut: true,
    nfsack: true,
    readroute: true,
    nfbutton: true,
    gatehold: true,
    gatefear: false,
    nfcut: false,
    cutspread: false,
    readelite: true,
    readsafe: true,
    follow0: false,
    gatespot: true,
    portaleta: false,
    cutportal: false,
    portalguide: false,
    nfshade: true,
    nfback: true,
    nfgiveway: true,
    clearcap: true,
    nfhandoff: false,
    capsure: true,
    timeroute: false,
    readtime: false,
    puteam: false,
    plancap: false,
    readahead: false,
    markearly: true,
    padblock: true,
    antisit: true,
    chaserace: true,
    defcut: false,
    defregrab: false,
    flagoutgrab: true,
    spread: true,
    spawnfear: false,
    reghyst: false,
    puway: true,
    eggform: true,
    eggbank: true,
    puhunt: true,
    puyield: true,
    bankline: true,
    commit: false,
    commitjuke: false,
    linebrake: false,
    gatesack: false,
};

pub const BB_BOOST: u8 = 1;
pub const BB_LAUNCH: u8 = 2;
pub const BB_HIT: u8 = 4;
pub const BB_CALM: u8 = 8;
pub const BB_SKILL: u8 = 16;
pub const BB_DEFAULT: u8 = 0;
static BB_EXTRA: std::sync::atomic::AtomicU8 = std::sync::atomic::AtomicU8::new(0);
/// is this bots-bombs switch on
#[inline]
pub fn bb(bit: u8) -> bool {
    (BB_DEFAULT | BB_EXTRA.load(std::sync::atomic::Ordering::Relaxed)) & bit != 0
}
/// a ladder build's switches from a list of names (boost, launch, hit, calm, all); never called by a game server
pub fn bb_set(names: &str) -> u8 {
    let mut v = 0u8;
    for n in names.split(',').map(|s| s.trim()) {
        v |= match n {
            "boost" => BB_BOOST,
            "launch" => BB_LAUNCH,
            "hit" => BB_HIT,
            "calm" => BB_CALM,
            "skill" => BB_SKILL,
            "all" => BB_BOOST | BB_LAUNCH | BB_HIT | BB_CALM,
            _ => 0,
        };
    }
    BB_EXTRA.store(v, std::sync::atomic::Ordering::Relaxed);
    v
}

/// every switch by its TypeScript name (the harness compares them)
pub fn flag_list() -> Vec<(&'static str, bool)> {
    vec![("gatetime", BOT_FLAGS.gatetime), ("jukebounce", BOT_FLAGS.jukebounce), ("jukelook", BOT_FLAGS.jukelook), ("predictwall", BOT_FLAGS.predictwall), ("pugrab", BOT_FLAGS.pugrab), ("spikegap", BOT_FLAGS.spikegap), ("openroute", BOT_FLAGS.openroute), ("nfspike", BOT_FLAGS.nfspike), ("intercept", BOT_FLAGS.intercept), ("interceptctf", BOT_FLAGS.interceptctf), ("padline", BOT_FLAGS.padline), ("padroute", BOT_FLAGS.padroute), ("grabescape", BOT_FLAGS.grabescape), ("routecut", BOT_FLAGS.routecut), ("nfsack", BOT_FLAGS.nfsack), ("readroute", BOT_FLAGS.readroute), ("nfbutton", BOT_FLAGS.nfbutton), ("gatehold", BOT_FLAGS.gatehold), ("gatefear", BOT_FLAGS.gatefear), ("nfcut", BOT_FLAGS.nfcut), ("cutspread", BOT_FLAGS.cutspread), ("readelite", BOT_FLAGS.readelite), ("readsafe", BOT_FLAGS.readsafe), ("follow0", BOT_FLAGS.follow0), ("gatespot", BOT_FLAGS.gatespot), ("portaleta", BOT_FLAGS.portaleta), ("cutportal", BOT_FLAGS.cutportal), ("portalguide", BOT_FLAGS.portalguide), ("nfshade", BOT_FLAGS.nfshade), ("nfback", BOT_FLAGS.nfback), ("nfgiveway", BOT_FLAGS.nfgiveway), ("clearcap", BOT_FLAGS.clearcap), ("nfhandoff", BOT_FLAGS.nfhandoff), ("capsure", BOT_FLAGS.capsure), ("timeroute", BOT_FLAGS.timeroute), ("readtime", BOT_FLAGS.readtime), ("puteam", BOT_FLAGS.puteam), ("plancap", BOT_FLAGS.plancap), ("readahead", BOT_FLAGS.readahead), ("markearly", BOT_FLAGS.markearly), ("padblock", BOT_FLAGS.padblock), ("antisit", BOT_FLAGS.antisit), ("chaserace", BOT_FLAGS.chaserace), ("flagoutgrab", BOT_FLAGS.flagoutgrab), ("spread", BOT_FLAGS.spread), ("spawnfear", BOT_FLAGS.spawnfear), ("reghyst", BOT_FLAGS.reghyst), ("puway", BOT_FLAGS.puway), ("eggform", BOT_FLAGS.eggform), ("eggbank", BOT_FLAGS.eggbank), ("puhunt", BOT_FLAGS.puhunt), ("puyield", BOT_FLAGS.puyield), ("bankline", BOT_FLAGS.bankline), ("commit", BOT_FLAGS.commit), ("commitjuke", BOT_FLAGS.commitjuke), ("linebrake", BOT_FLAGS.linebrake)]
}
