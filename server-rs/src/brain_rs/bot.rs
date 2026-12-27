//! bot.ts: the Bot (its think, rethink and decide here; its targets, plays and route in bot_targets.rs, bot_plays.rs
//! and bot_route.rs as more `impl Bot` blocks), the state types several files share (Target, Assignment, DriveState,
//! Line, JukeMem, JukeStep, Shot), and the per-room books bot.ts keeps in WeakMaps keyed by the room. Every field is
//! the TypeScript's, snake_case, with its first value; a reference to a feature is its index, to a player its id.
use super::map::BotData;
use super::rng::Rng;
use super::world::{Level, Room};

/// what a think reads and writes besides the Bot itself: the copy (read only), the map's bot data (caches built on
/// first ask), the room's books, and Math.random
pub struct Ctx<'a> {
    pub room: &'a Room,
    pub data: &'a mut BotData,
    pub books: &'a mut Books,
    pub rng: &'a mut Rng,
    /// every OTHER bot of the room (the thinking one is not in it: use `self` for it): the room's list before the
    /// thinking bot, then `bots_after`, the list after it (empty outside a think)
    pub bots: &'a [(u8, Bot)],
    pub bots_after: &'a [(u8, Bot)],
}
impl<'a> Ctx<'a> {
    /// the bot of this player, unless it is the one thinking (None then, and for people)
    pub fn bot_of(&self, id: u8) -> Option<&Bot> {
        self.bots.iter().chain(self.bots_after).find(|b| b.0 == id).map(|b| &b.1)
    }
}

/// bot.ts Target: where a think goes. `uid` stands for the TypeScript's object identity (`target === this.shotTarget`):
/// each Target a function makes gets a new one from Books::uid; a copy keeps it
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Target {
    pub x: f64,
    pub y: f64,
    pub slow: bool,
    pub direct: bool,
    pub l: Option<f64>,
    pub lined: bool,
    pub uid: u64,
}

/// botTeam.ts Job
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Job {
    Carry,
    Attack,
    Defend,
    Chase,
    Regrab,
    Escort,
    Button,
    Anti,
}
/// botTeam.ts Assignment
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Assignment {
    pub job: Job,
    pub slot: i32,
    /// button: the button feature to hold
    pub btn: Option<usize>,
    /// defend: the enemy to mark (an id)
    pub mark: Option<u8>,
}

/// which of the map's clearances a Line was drawn on (botDrive.ts Line.c: the object; here the cache it came from)
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ClearOf {
    /// botMap.ts clearanceFor(view, floor)
    Plain(u8),
    /// botMap.ts spikeClearanceFor(view, floor)
    Spikes(u8),
}
/// botDrive.ts Line
#[derive(Clone, Debug, PartialEq)]
pub struct Line {
    pub x: Vec<f64>,
    pub y: Vec<f64>,
    pub v: Vec<f64>,
    pub s: Vec<f64>,
    pub c: ClearOf,
}
/// botDrive.ts DriveState
#[derive(Clone, Debug, Default)]
pub struct DriveState {
    pub path: Option<Vec<i32>>,
    pub corners: Vec<f64>,
    pub line: Option<Line>,
    pub want: Want,
    pub stall: f64,
    pub free: f64,
}
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Want {
    pub x: f64,
    pub y: f64,
    pub seg: f64,
}
/// botJuke.ts JukeMem
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct JukeMem {
    pub i: i32,
    pub i2: i32,
    pub hold: i32,
    pub at: i64,
    pub kept: bool,
}
/// botJuke.ts JukeStep
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct JukeStep {
    pub cur: i32,
    pub g: i32,
    pub at: i64,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ShotKind {
    Grab,
    Test,
    Snipe,
}
/// bot.ts Bot.shot: a pad shot being taken
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Shot {
    pub pi: i32,
    pub a: f64,
    pub kind: ShotKind,
    pub until: i64,
    pub fly: i64,
    pub lined: bool,
    pub round: i32,
    pub go: i64,
}
/// bot.ts Bot.snipeQ
#[derive(Clone, Debug)]
pub struct SnipeQ {
    pub n: i32,
    pub ci: i32,
    pub tried: i32,
    pub bt: f64,
    pub found: bool,
    pub at: i64,
    pub t_run: f64,
    pub pi: Vec<i32>,
    pub a: Vec<i32>,
    pub bpi: i32,
    pub ba: i32,
    pub btag: f64,
    pub bgo: f64,
}
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Xy {
    pub x: f64,
    pub y: f64,
}
/// bot.ts Bot.steer (benches)
#[derive(Clone, Copy, Debug, Default)]
pub struct Steer {
    pub ux: f64,
    pub uy: f64,
    pub wx: f64,
    pub wy: f64,
    pub t: i64,
    pub k0: u32,
    pub juke: i32,
    pub look: f64,
    pub why: i32,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Role {
    Offense,
    Defense,
}

/// bot.ts:132 Skill: how often a level thinks, how tightly it steers, how far ahead it aims, how hard it dodges, its
/// slips and aim noise, how much it knows (tactics), how fast its team replans (react), and its juke
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Skill {
    pub think: [i64; 2],
    pub thresh: f64,
    pub lead: f64,
    pub dodge: f64,
    pub slip: f64,
    pub noise: f64,
    pub tactics: i32,
    pub react: f64,
    pub juke: i32,
    pub juke_steps: i32,
}
/// bot.ts:133 SKILL (BOT_OFF has no x_ switch: expertSkill is SKILL.expert)
pub const SKILL_TRAINEE: Skill = Skill { think: [14, 20], thresh: 1.8, lead: 0.0, dodge: 0.0, slip: 0.4, noise: 0.0, tactics: 0, react: 60.0, juke: 0, juke_steps: 0 };
pub const SKILL_ROOKIE: Skill = Skill { think: [6, 10], thresh: 1.3, lead: 0.0, dodge: 0.3, slip: 0.12, noise: 0.2, tactics: 0, react: 40.0, juke: 0, juke_steps: 0 };
pub const SKILL_REGULAR: Skill = Skill { think: [2, 3], thresh: 0.5, lead: 0.25, dodge: 1.0, slip: 0.0, noise: 0.08, tactics: 1, react: 24.0, juke: 0, juke_steps: 0 };
pub const SKILL_ELITE: Skill = Skill { think: [2, 3], thresh: 0.25, lead: 0.4, dodge: 1.5, slip: 0.0, noise: 0.0, tactics: 2, react: 12.0, juke: 8, juke_steps: 2 };
pub const SKILL_EXPERT: Skill = Skill { think: [2, 3], thresh: 0.2, lead: 0.4, dodge: 1.8, slip: 0.0, noise: 0.0, tactics: 3, react: 3.0, juke: 24, juke_steps: 2 };
/// a level's Skill
pub fn skill_of(l: Level) -> &'static Skill {
    match l {
        Level::Trainee => &SKILL_TRAINEE,
        Level::Rookie => &SKILL_ROOKIE,
        Level::Regular => &SKILL_REGULAR,
        Level::Elite => &SKILL_ELITE,
        Level::Expert => &SKILL_EXPERT,
    }
}
/// bot.ts:156 x3: an Expert-only feature that's on (BOT_OFF has no x_ switch)
#[inline]
pub fn x3(sk: &Skill) -> bool {
    sk.tactics >= 3
}

pub const SNIPE_T: usize = 150;
pub const SNIPE_Q: usize = 24;

/// bot.ts's per-room books (PU_CLAIMS, GRABS, SLOTS, LANES, SEEN, thinks, planTurns, buckets, unitsNow, shutMemo,
/// botMap.ts searchSpent) and the Target uids; W3's and W4's own per-room books go in their own structs here when they
/// land (books.w3, books.w4)
#[derive(Default)]
pub struct Books {
    pub uid: u64,
    /// W3's (seen.rs W3Books: botSeen, botIntercept, botRead, botHop and the per-map caches of botEscape/botIntercept)
    pub w3: super::seen::W3Books,
    /// W2's (bot_route.rs W2Books: each bot's holdBtn, button job and role as the other bots read them)
    pub w2: super::bot_route::W2Books,
    /// W4: botTeam.ts plans (team.rs)
    pub w4: super::team::W4Books,
    /// bot.ts SEEN (seeBalls), GRABS (grabSeen), thinks (thinkTurn), SLOTS (thinkSlot: STAGGER is off, unused)
    pub seen: super::bot_think::Seen,
    pub grabs: super::bot_think::Grabs,
    pub thinks: super::bot_think::Turn,
    /// bot.ts LANES (laneRoute, bot_plays_w1.rs)
    pub lanes: super::bot_plays_w1::Lanes,
    /// scope 2's per-room books (s2.rs)
    pub s2: super::s2::S2Books,
    /// botMap.ts searchSpent's books (the tick, and the map's searchPops at the room's first ask that tick)
    pub spent: Option<(i64, f64)>,
    /// W5: bot.ts SNH, snipe2's way home by cell (bot_snipe.rs)
    pub w5: super::bot_snipe::W5Books,
    /// Eggball (W5): eggBot.ts's caches and the egg (s2_egg.rs)
    pub egg: super::s2_egg::EggBooks,
    /// scope 2 (S2-B): Knockout's mirror, the item pads, a flag game's abilities (s2b.rs)
    pub s2b: super::s2b::S2bBooks,
}
impl Books {
    /// a new Target's identity
    pub fn uid(&mut self) -> u64 {
        self.uid += 1;
        self.uid
    }
}

/// bot.ts shadeWay: our carrier's cell, the zone's field it was made on (TS identity: Rc::ptr_eq), the way
#[derive(Clone, Debug)]
pub struct ShadeWay {
    pub cell: i64,
    pub zone: super::map::Field,
    pub route: Vec<usize>,
}

/// bot.ts Bot
pub struct Bot {
    pub level: Level,
    pub path: Vec<i32>,
    pub path_target: i32,
    pub repath: i64,
    pub keys: u32,
    pub next_think: i64,
    pub stuck: f64,
    pub g_prog: (f64, f64, i64),
    pub held_up: bool,
    pub role: Role,
    pub wait_at: Option<Xy>,
    pub hold_btn: Option<usize>,
    pub blocked: f64,
    pub sidestep: f64,
    pub drive: DriveState,
    pub side_sign: f64,
    pub hold_until: i64,
    pub job: Option<Assignment>,
    pub noise_x: f64,
    pub noise_y: f64,
    pub noise_at: i64,
    pub waited: f64,
    /// unstick.rs: the still clock and a move being made (bots-unstick switches)
    pub un: super::unstick::Un,
    pub shot: Option<Shot>,
    pub shot_keys: i64,
    pub shot_at: i64,
    pub shot_target: Option<Target>,
    pub steer: Steer,
    pub shot_next: i64,
    pub hover: Option<Xy>,
    pub hover_at: i64,
    pub action: bool,
    pub seen: i32,
    pub stretched: bool,
    pub their_held: bool,
    pub their_score: i32,
    pub ret_at: i64,
    pub pg_done: i64,
    pub path_wait: bool,
    pub kiss: bool,
    pub no_grab: Option<usize>,
    pub think_late: bool,
    pub budget_wait: i64,
    pub budget_at: i64,
    pub thought_at: i64,
    pub ic_at: i64,
    pub ic_spot: Option<(f64, f64, i64)>,
    pub safe_until: i64,
    /// (foesSeen's list: ids, refilled each think)
    pub foes: Vec<u8>,
    pub mode_steered: bool,
    pub mate_out: Xy,
    pub mate_since: i64,
    pub side_mate: i32,
    pub side_sg: f64,
    pub side_at: i64,
    pub pad_hold_since: i64,
    pub pad_avoid_since: i64,
    pub pad_avoid_at: i64,
    pub pad_mate: i32,
    pub mate_off_until: i64,
    pub pass_mate: i32,
    pub pass_until: i64,
    pub push_out: (f64, f64, bool),
    pub ct_since: i64,
    pub heels_at: i64,
    pub or_votes: f64,
    pub ct_until: i64,
    pub ct_keys: u32,
    pub ct_tries: f64,
    pub ct_free_at: i64,
    pub g_path: Vec<i32>,
    pub loop_slow: f64,
    pub loop_out: f64,
    pub loop_key: f64,
    pub g_goal: i32,
    pub g_repath: i64,
    pub held_down: bool,
    pub flip_slow: f64,
    pub snipe_at: i64,
    pub juke_mem: JukeMem,
    pub juke_step: JukeStep,
    pub juke_at: i64,
    pub snipe_cx: Vec<f32>,
    pub snipe_cy: Vec<f32>,
    pub snipe_q: SnipeQ,
    pub snipe_box: [f32; 4],
    pub pressed: bool,
    pub sack: bool,
    pub carrier_out: Xy,
    pub bomb_was: i32,
    /// bots-bombskill: the bomb and throw way picked (bomb_skill.rs)
    pub bomb_skill: super::bomb_skill::SkillMem,
    pub grab_wait: f64,
    pub esc_from: f64,
    pub esc_last: i64,
    pub esc_go: i64,
    pub clear: bool,
    pub cap_sure: f64,
    pub cap_xs: Vec<f32>,
    pub cap_ys: Vec<f32>,
    /// readroute (bot.ts cutAt): where this bot, as first chaser, last cut their carrier off (x, y, tick); W3's smart
    /// target sets it, W2's pastMateCut reads a teammate's
    pub cut_at: Option<(f64, f64, i64)>,
    /// defcut (defense.rs): the cut point this bot holds (x, y, since tick, lane)
    pub def_at: Option<(f64, f64, i64, u8)>,
    /// botPowers.ts State (W4, powers.rs)
    pub pw4: super::powers::PowerState,
    /// scope 2's per-bot state (s2.rs)
    pub s2: super::s2::S2Bot,
    /// bot.ts nfDepth (nfDepthCost's kept cost, bot_fns.rs)
    pub nf_depth: Option<super::bot_fns::NfDepth>,
    /// bot.ts snipePlan: the pad snipe kept for a moment once picked (bot_snipe.rs)
    pub snipe_plan: Option<super::bot_snipe::SnipePlan>,
    /// bot.ts shadeWay (nfshade: the way from our carrier's cell into the zone we guard)
    pub shade_way: Option<ShadeWay>,
    /// bot.ts guardPlan (puGuard, W4 bot_plays.rs)
    pub guard_plan: Option<super::bot_plays::GuardPlan>,
    /// bot.ts clearPlan (clearTarget, W4 bot_plays.rs)
    pub clear_plan: Option<super::bot_plays::ClearPlan>,
}

impl Bot {
    pub fn new(level: Level) -> Bot {
        Bot {
            level,
            path: vec![],
            path_target: -1,
            repath: 0,
            keys: 0,
            next_think: 0,
            stuck: 0.0,
            g_prog: (0.0, 0.0, -1_000_000_000),
            held_up: false,
            role: Role::Offense,
            wait_at: None,
            hold_btn: None,
            blocked: 0.0,
            sidestep: 0.0,
            drive: DriveState::default(),
            side_sign: 1.0,
            hold_until: 0,
            job: None,
            noise_x: 0.0,
            noise_y: 0.0,
            noise_at: 0,
            waited: 0.0,
            un: super::unstick::Un::default(),
            shot: None,
            shot_keys: -1,
            shot_at: -1,
            shot_target: None,
            steer: Steer { t: -1, juke: -1, ..Steer::default() },
            shot_next: 0,
            hover: None,
            hover_at: 0,
            action: false,
            seen: -1,
            stretched: false,
            their_held: false,
            their_score: 0,
            ret_at: -1_000_000_000,
            pg_done: -1,
            path_wait: false,
            kiss: false,
            no_grab: None,
            think_late: false,
            budget_wait: 0,
            budget_at: -1,
            thought_at: -1,
            ic_at: -1_000_000_000,
            ic_spot: None,
            safe_until: 0,
            foes: vec![],
            mode_steered: false,
            mate_out: Xy::default(),
            mate_since: -1,
            side_mate: -1,
            side_sg: 1.0,
            side_at: -1_000_000_000,
            pad_hold_since: -1,
            pad_avoid_since: -1,
            pad_avoid_at: -1,
            pad_mate: -1,
            mate_off_until: 0,
            pass_mate: -1,
            pass_until: 0,
            push_out: (0.0, 0.0, false),
            ct_since: -1,
            heels_at: -1_000_000_000,
            or_votes: 0.0,
            ct_until: 0,
            ct_keys: 0,
            ct_tries: 0.0,
            ct_free_at: 0,
            g_path: vec![],
            loop_slow: 0.0,
            loop_out: 0.0,
            loop_key: 0.0,
            g_goal: -1,
            g_repath: 0,
            held_down: false,
            flip_slow: 0.0,
            snipe_at: 0,
            juke_mem: JukeMem { i: 0, i2: 0, hold: 0, at: -1, kept: false },
            juke_step: JukeStep { cur: 0, g: -1, at: -1 },
            juke_at: -1,
            snipe_cx: vec![0.0; SNIPE_T],
            snipe_cy: vec![0.0; SNIPE_T],
            snipe_q: SnipeQ { n: 0, ci: 0, tried: 0, bt: f64::INFINITY, found: false, at: 0, t_run: 0.0, pi: vec![0; SNIPE_Q], a: vec![0; SNIPE_Q], bpi: 0, ba: 0, btag: 0.5, bgo: 0.0 },
            snipe_box: [0.0; 4],
            pressed: false,
            sack: false,
            carrier_out: Xy::default(),
            bomb_was: -1,
            bomb_skill: super::bomb_skill::SkillMem::default(),
            grab_wait: 0.0,
            esc_from: 0.0,
            esc_last: -1_000_000_000,
            esc_go: -1_000_000_000,
            clear: false,
            cap_sure: 0.0,
            cap_xs: vec![0.0; 160],
            cap_ys: vec![0.0; 160],
            cut_at: None,
            def_at: None,
            pw4: Default::default(),
            nf_depth: None,
            s2: Default::default(),
            snipe_plan: None,
            shade_way: None,
            guard_plan: None,
            clear_plan: None,
        }
    }
    /// bot.ts:757 skill: the level's Skill (a Regular's for a while after a think threw: never here)
    pub fn skill(&self, room: &Room) -> &'static Skill {
        if self.safe_until > room.tick {
            return &SKILL_REGULAR;
        }
        // (botLevelOf's mini cap: an Expert plays Elite in a mini-game, s2.rs)
        debug_assert_eq!(room.map.mini_cap, super::s2::mini_capped(&room.map.def));
        if self.level == Level::Expert && room.map.mini_cap {
            return &SKILL_ELITE;
        }
        skill_of(self.level)
    }
}
