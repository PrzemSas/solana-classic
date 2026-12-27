// One migration from the completed, paused private trial. No reset of the
// daily bucket, no second initialization, no governance setter after migration.
use super::*;
pub(super) const OLD: Pubkey =
    solana_program::pubkey!("ChEg46nJrwJcXwP2yA11pUQuQVerCfjYi7aqJi86GLiA");
const SOLANA_PAYER: Pubkey =
    solana_program::pubkey!("DaiDKYhwws28Yi8gAPKV5pji3SivSa6UXLR51W5NZTXK");
pub(super) const CLASSIC_PAYER: Pubkey =
    solana_program::pubkey!("DGupYKxLtnHNX2FyyXFq9EBgW48JSYfhuCmX8nEyaDRu");
#[cfg(not(feature = "depth"))]
pub(super) const CAP: u64 = 5_000_000_000;
#[cfg(feature = "depth")]
pub(super) const CAP: u64 = 250_000_000_000;
#[cfg(feature = "depth")]
pub(super) const OPENING_LIMIT: u64 = 200_000_000_000;
pub(super) const LIMIT: u64 = 2_000_000_000;
const DAILY: u64 = CAP;

pub(super) fn migrated(c: &Config) -> bool {
    (c.cap, c.limit, c.daily) == (CAP, LIMIT, DAILY) && c.creator != OLD
}
fn transition(c: &mut Config, next: Pubkey) -> ProgramResult {
    c.check()?;
    if c.creator != OLD
        || c.flags != INITIAL
        || c.outstanding != 0
        || (c.cap, c.limit, c.daily) != (TRIAL, TRIAL, TRIAL)
        || c.day == 0
        || c.settled != TRIAL
        || !valid_user(&next)
        || MEMBERS.contains(&next)
        || [OLD, SOLANA_PAYER, CLASSIC_PAYER].contains(&next)
    {
        return Err(BAD);
    }
    c.creator = next;
    c.cap = CAP;
    c.limit = LIMIT;
    c.daily = DAILY;
    c.check()
}
#[inline(never)]
pub(super) fn migrate(accounts: &[AccountInfo], mut c: Config) -> ProgramResult {
    let (instructions, accounts) = accounts.split_last().ok_or(BAD)?;
    single_source(instructions)?;
    let [payer, registry, asset, old, next, rest @ ..] = accounts else {
        return Err(BAD);
    };
    let admin = if ON_CLASSIC {
        CLASSIC_PAYER
    } else {
        SOLANA_PAYER
    };
    if *payer.key != admin
        || *old.key != OLD
        || !old.is_signer
        || !next.is_signer
        || old.executable
        || next.executable
        || next.owner != &system_program::ID
        || !next.data_is_empty()
    {
        return Err(BAD);
    }
    transition(&mut c, *next.key)?;
    if ON_CLASSIC {
        let [pool, committee @ ..] = rest else {
            return Err(BAD);
        };
        quorum(committee)?;
        pda(pool, &[b"pool", asset.key.as_ref()], &EXCHANGE)?;
        if pool.owner != &system_program::ID
            || !pool.data_is_empty()
            || pool.executable
            || supply(asset, registry, 0)? != 0
        {
            return Err(BAD);
        }
    } else {
        quorum(rest)?;
        custody(asset, registry, 0)?;
    }
    write(registry, &c)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn current() -> Config {
        Config {
            magic: CFG,
            creator: OLD,
            cap: TRIAL,
            limit: TRIAL,
            daily: TRIAL,
            outstanding: 0,
            day: 9000,
            settled: TRIAL,
            flags: 15,
        }
    }
    #[test]
    fn one_time_paused_preserves_settlement_and_wire() {
        assert_eq!(borsh::to_vec(&Action::Migrate).unwrap(), [7]);
        assert!(Action::try_from_slice(&[7, 0]).is_err());
        let mut c = current();
        let next = Pubkey::new_from_array([1; 32]);
        transition(&mut c, next).unwrap();
        assert_eq!(borsh::to_vec(&c).unwrap().len(), 89);
        assert!(migrated(&c));
        assert_eq!(
            (c.cap, c.limit, c.daily, c.flags, c.day, c.settled),
            (CAP, 2_000_000_000, CAP, 15, 9000, TRIAL)
        );
        assert!(transition(&mut c, next).is_err());
        assert!(c.track(LIMIT + 1, true).is_err());
        c.track(LIMIT, true).unwrap();
        c.outstanding = CAP - 1_000_000_000;
        assert!(c.track(1_000_000_001, true).is_err());
        c.track(1_000_000_000, true).unwrap();
        assert_eq!(c.outstanding, CAP);
    }
    #[test]
    fn rejects_open_nonempty_wrong_configuration_and_roles() {
        let next = Pubkey::new_from_array([1; 32]);
        for k in [
            SOLANA_PAYER,
            CLASSIC_PAYER,
            OLD,
            MEMBERS[2],
            Pubkey::default(),
            route(),
        ] {
            assert!(transition(&mut current(), k).is_err())
        }
        for flags in 0..15 {
            let mut c = current();
            c.flags = flags;
            assert!(transition(&mut c, next).is_err());
        }
        for change in 0..7 {
            let mut c = current();
            match change {
                0 => c.outstanding = 1,
                1 => c.day = 0,
                2 => c.settled = 0,
                3 => c.cap += 1,
                4 => c.daily += 1,
                5 => c.limit -= 1,
                _ => c.creator = next,
            }
            assert!(transition(&mut c, next).is_err());
        }
    }

    #[cfg(feature = "depth")]
    #[test]
    fn depth_allowance_is_exactly_scoped_and_never_persisted() {
        let mut c = current();
        let creator = Pubkey::new_from_array([3; 32]);
        transition(&mut c, creator).unwrap();
        assert_eq!(
            (c.cap, c.limit, c.daily),
            (250_000_000_000, 2_000_000_000, 250_000_000_000)
        );
        let e = make_event(false, creator, OPENING_LIMIT, 3, 100).unwrap();
        for flags in 0..=15 {
            c.flags = flags;
            assert_eq!(
                c.event_limit(&e),
                if flags == PRIVATE {
                    200_000_000_000
                } else {
                    LIMIT
                }
            );
        }
        c.flags = PRIVATE;
        for wrong in [
            make_event(false, creator, OPENING_LIMIT, 4, 100).unwrap(),
            make_event(false, MEMBERS[0], OPENING_LIMIT, 3, 100).unwrap(),
            make_event(true, creator, OPENING_LIMIT, 3, 100).unwrap(),
            Event {
                recipient: MEMBERS[0],
                ..e.clone()
            },
            Event {
                sender: MEMBERS[0],
                ..e.clone()
            },
        ] {
            assert_eq!(c.event_limit(&wrong), LIMIT);
        }
        c.outstanding = 1;
        assert_eq!(c.event_limit(&e), LIMIT);
        c.outstanding = 0;
        c.cap -= 1;
        assert_eq!(c.event_limit(&e), LIMIT);
        c.cap = CAP;
        let limit = c.event_limit(&e);
        assert!(c.track_limited(OPENING_LIMIT + 1, true, limit).is_err());
        assert_eq!(c.outstanding, 0);
        c.track_limited(OPENING_LIMIT, true, limit).unwrap();
        assert_eq!(c.event_limit(&e), LIMIT);
        assert_eq!((c.limit, c.outstanding), (LIMIT, OPENING_LIMIT));
        assert!(c.track(LIMIT + 1, false).is_err());
        c.flags = 0;
        assert!(c.track(LIMIT + 1, true).is_err());
        assert!(c.track(LIMIT + 1, false).is_err());
    }

    #[cfg(all(feature = "depth", feature = "classic"))]
    #[test]
    fn depth_issue_obeys_prior_daily_use_and_remaining_headroom() {
        let mut c = current();
        let creator = Pubkey::new_from_array([3; 32]);
        transition(&mut c, creator).unwrap();
        c.flags = PRIVATE;
        let e = make_event(false, creator, OPENING_LIMIT, 3, 100).unwrap();
        let now = (c.day * 86400 + 5) as i64;
        c.settled = DAILY - OPENING_LIMIT + 1;
        assert!(c.settle_limited(e.amount, now, c.event_limit(&e)).is_err());
        assert_eq!((c.outstanding, c.settled), (0, DAILY - OPENING_LIMIT + 1));
        c.settled = TRIAL;
        c.settle_limited(e.amount, now, c.event_limit(&e)).unwrap();
        assert_eq!(
            (c.outstanding, c.settled),
            (OPENING_LIMIT, OPENING_LIMIT + TRIAL)
        );
        assert!(c.settle_limited(e.amount, now, c.event_limit(&e)).is_err());
        c.flags = 0;
        for _ in 0..24 {
            c.settle(LIMIT, now).unwrap();
        }
        assert!(c.settle(LIMIT, now).is_err());
        c.settle(LIMIT - TRIAL, now).unwrap();
        assert_eq!(c.settled, DAILY);
        c.settle(TRIAL, now + 86400).unwrap();
        assert_eq!(c.outstanding, CAP);
        assert!(c.settle(1, now + 86400).is_err());
    }
}
