use super::*;
fn person() -> Pubkey {
    Pubkey::new_from_array([1; 32])
}
fn limits() -> Config {
    Config {
        magic: CFG,
        creator: person(),
        cap: 100,
        limit: 40,
        daily: 50,
        outstanding: 0,
        day: 0,
        settled: 0,
        flags: INITIAL,
    }
}
#[test]
fn domain_and_wire_match_sdk() {
    let c = limits();
    assert_eq!(borsh::to_vec(&c).unwrap().len(), 89);
    assert_eq!(
        borsh::to_vec(&Custody {
            magic: SAFE,
            floor: 1
        })
        .unwrap()
        .len(),
        16
    );
    assert_eq!(
        route().to_string(),
        "E65RgHqs6VmtEfkePMUgX8KcxJY4LB2nZvXrqinGwkNm"
    );
    for back in [false, true] {
        let e = make_event(back, person(), 123456789, 11, 4444).unwrap();
        assert_eq!(
            e.source_event.to_string(),
            if back {
                "7oWsjaxie2P6EfczJ1CGg7dgmPyLu9oeeUSb3392fDJn"
            } else {
                "2qbjhDAFC92GffQRceeZzNAo8d7A73ce7ve3xxAjnXR6"
            }
        );
        let bytes = borsh::to_vec(&e).unwrap();
        assert_eq!(bytes.len(), 297);
        assert_eq!(&bytes[264..272], &123456789u64.to_le_bytes());
        assert_eq!(bytes[296], back as u8);
        let mut instruction = borsh::to_vec(&Action::Settle(e)).unwrap();
        assert_eq!(instruction[0], 3);
        assert_eq!(instruction[1..], bytes);
        assert!(Action::try_from_slice(&instruction[..297]).is_err());
        instruction.push(0);
        assert!(Action::try_from_slice(&instruction).is_err());
    }
}
#[test]
fn rejects_substitution_and_wrong_side() {
    let e = make_event(!ON_CLASSIC, person(), 99, 1, 50).unwrap();
    incoming(&e, person()).unwrap();
    assert!(incoming(&e, MEMBERS[0]).is_err());
    assert!(incoming(
        &make_event(ON_CLASSIC, person(), 99, 1, 50).unwrap(),
        person()
    )
    .is_err());
    for offset in [0, 8, 40, 72, 104, 136, 168, 200, 232, 272, 288, 296] {
        let mut bytes = borsh::to_vec(&e).unwrap();
        bytes[offset] ^= 1;
        let bad = Event::try_from_slice(&bytes).unwrap();
        assert!(incoming(&bad, person()).is_err());
    }
    for (user, amount, nonce, slot) in [
        (Pubkey::default(), 1, 1, 1),
        (route(), 1, 1, 1),
        (person(), 0, 1, 1),
        (person(), 1, 0, 1),
        (person(), 1, 1, 0),
    ] {
        assert!(make_event(false, user, amount, nonce, slot).is_err());
    }
    assert!(process_instruction(&Pubkey::default(), &[], &[0]).is_err());
}
#[test]
fn capped_conservation_in_both_directions() {
    let mut c = limits();
    assert!(c.track(0, true).is_err());
    assert!(c.track(41, true).is_err());
    assert!(c.track(1, false).is_err());
    c.track(40, true).unwrap();
    c.track(40, true).unwrap();
    assert!(c.track(21, true).is_err());
    assert_eq!(c.outstanding, 80);
    c.track(20, true).unwrap();
    for _ in 0..4 {
        c.track(25, false).unwrap();
    }
    assert_eq!(c.outstanding, 0);
    c.cap = u64::MAX;
    c.outstanding = u64::MAX;
    assert!(c.track(1, true).is_err());
    assert!(covered(10, 10, 1).is_err());
    assert!(covered(u64::MAX, 10, u64::MAX).is_err());
    assert!(covered(10, 0, 0).is_err());
    // Donated funds do not increase tracked redemption rights.
    c.outstanding = 1;
    covered(500, 10, c.outstanding).unwrap();
    assert!(c.track(2, false).is_err());
}
#[test]
fn no_stale_day_or_budget_carryover() {
    let mut c = limits();
    if !ON_CLASSIC {
        c.outstanding = 100;
    }
    c.settle(40, 86400).unwrap();
    assert!(c.settle(11, 86405).is_err());
    assert!(c.settle(10, 86399).is_err());
    c.settle(10, 172799).unwrap();
    assert!(c.settle(1, 172799).is_err());
    c.settle(40, 172800).unwrap();
    assert_eq!(c.settled, 40);
    assert!(c.settle(1, -1).is_err());
}
#[test]
fn staged_pauses_and_creator_only_trial() {
    let mut c = limits();
    for flag in [STOP_NEW, STOP_SETTLEMENT, STOP_MARKET] {
        assert!(c.active(flag, &c.creator).is_err());
    }
    c.flags = PRIVATE | STOP_MARKET;
    c.active(STOP_NEW, &c.creator).unwrap();
    c.active(STOP_SETTLEMENT, &c.creator).unwrap();
    assert!(c.active(STOP_NEW, &MEMBERS[0]).is_err());
    c.flags = STOP_NEW;
    assert!(c.active(STOP_NEW, &c.creator).is_err());
    c.active(STOP_SETTLEMENT, &MEMBERS[0]).unwrap();
    c.flags = 16;
    assert!(c.check().is_err());
    c.flags = 0;
    c.limit = 0;
    assert!(c.check().is_err());
}
fn account(key: &'static Pubkey, owner: &'static Pubkey, signed: bool) -> AccountInfo<'static> {
    AccountInfo::new(
        key,
        signed,
        true,
        Box::leak(Box::new(0)),
        &mut [],
        owner,
        false,
    )
}
#[test]
fn committee_is_distinct_and_claims_are_permanent() {
    let a = account(&MEMBERS[0], &system_program::ID, true);
    let b = account(&MEMBERS[1], &system_program::ID, true);
    let c = account(&MEMBERS[2], &system_program::ID, true);
    let fake = account(&MEMBERS[2], &system_program::ID, false);
    quorum(&[a.clone(), b.clone(), c]).unwrap();
    assert!(quorum(&[a.clone(), b.clone(), fake]).is_err());
    assert!(quorum(&[a.clone(), b.clone(), a.clone()]).is_err());
    let mut sys = account(&system_program::ID, &system_program::ID, false);
    sys.executable = true;
    let claimed = account(&MEMBERS[3], &LOCAL, false);
    assert_eq!(
        allocate(&a, &claimed, &sys, &LOCAL, 297, &[b"claim"]),
        Err(ProgramError::AccountAlreadyInitialized)
    );
    assert!(pda(&claimed, &[b"vault"], &VAULT).is_err());
    assert!(read::<Config>(&b, &LOCAL).is_err());
    assert!(supply(&claimed, &b, 99).is_err());
}

#[test]
fn direct_only_and_unbundled_source() {
    assert!(direct(0).is_err());
    assert!(direct(1).is_ok());
    assert!(direct(2).is_err());
    assert!(direct(5).is_err());
    let mut fake = account(&MEMBERS[0], &system_program::ID, false);
    fake.is_writable = false;
    assert!(single_source(&fake).is_err());
    let mut lamports = 0;
    let mut bytes = [1, 0, 4, 0, 0, 0];
    let ix = AccountInfo::new(
        &solana_sdk_ids::sysvar::instructions::ID,
        false,
        false,
        &mut lamports,
        &mut bytes,
        &solana_sdk_ids::sysvar::ID,
        false,
    );
    single_source(&ix).unwrap();
    ix.try_borrow_mut_data().unwrap()[0] = 2;
    assert!(single_source(&ix).is_err());
    ix.try_borrow_mut_data().unwrap()[0] = 1;
    ix.try_borrow_mut_data().unwrap()[4] = 1;
    assert!(single_source(&ix).is_err());
}
#[test]
fn private_trial_is_amount_direction_nonce_and_state_bound() {
    let mut c = limits();
    c.cap = TRIAL * 5;
    c.limit = 2 * TRIAL;
    c.daily = 2 * TRIAL;
    c.flags = PRIVATE | STOP_MARKET;
    assert_eq!(TRIAL, 1_000_000);
    c.trial(false, TRIAL, 1).unwrap();
    assert!(c.trial(true, TRIAL, 2).is_err());
    for (amount, nonce) in [(1, 1), (TRIAL + 1, 1), (TRIAL, 2), (TRIAL, 0)] {
        assert!(c.trial(false, amount, nonce).is_err());
    }
    c.track(TRIAL, true).unwrap();
    assert!(c.trial(false, TRIAL, 1).is_err());
    c.trial(true, TRIAL, 2).unwrap();
    assert!(c.trial(true, TRIAL - 1, 2).is_err());
    assert!(c.trial(true, TRIAL, 1).is_err());
    c.track(TRIAL, false).unwrap();
    assert!(c.trial(true, TRIAL, 2).is_err());
    // The only eligible next nonce would derive the already occupied event PDA.
    let a = make_event(false, c.creator, TRIAL, 1, 10).unwrap();
    let b = make_event(false, c.creator, TRIAL, 1, 11).unwrap();
    assert_eq!(a.source_event, b.source_event);
    c.flags = 0;
    c.trial(false, TRIAL * 2, 89).unwrap();
}
