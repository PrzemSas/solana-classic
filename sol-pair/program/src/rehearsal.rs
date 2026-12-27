// Test-only native instruction exercise with synthetic, in-memory accounts.
// No signing, RPC, validator, transaction processor or persistent storage.
// We run the real Classic handlers; clock, rent, System and Token CPIs use
// narrow mocks. This cannot establish on-chain compute or runtime acceptance.
use super::*;
use solana_program::{
    instruction::Instruction,
    program_stubs::{set_syscall_stubs, SyscallStubs},
};
use token::TokenInstruction;

const SLOT: u64 = 123_456;
const DAY: u64 = 100;
#[cfg(feature = "depth")]
const BACKING: u64 = upgrade::OPENING_LIMIT;
#[cfg(not(feature = "depth"))]
const BACKING: u64 = 953_840_744;
type A = AccountInfo<'static>;
struct Stub;
struct Restore(Option<Box<dyn SyscallStubs>>);
impl Drop for Restore {
    fn drop(&mut self) {
        set_syscall_stubs(self.0.take().unwrap());
    }
}

fn token_state(a: &AccountInfo) -> Result<TokenAccount, ProgramError> {
    assert_eq!(*a.owner, spl_token_2022::ID);
    TokenAccount::unpack(&a.try_borrow_data()?)
}

fn system_call(data: &[u8], a: &[AccountInfo]) -> ProgramResult {
    match (data, a) {
        ([2, 0, 0, 0, amount @ ..], [from, to]) => {
            assert_eq!(*from.owner, system_program::ID);
            assert!(from.data_is_empty());
            let n = u64::from_le_bytes(amount.try_into().unwrap());
            let debit = sub(from.lamports(), n)?;
            let credit = add(to.lamports(), n)?;
            **from.try_borrow_mut_lamports()? = debit;
            **to.try_borrow_mut_lamports()? = credit;
        }
        ([8, 0, 0, 0, bytes @ ..], [target]) => {
            assert_eq!(*target.owner, system_program::ID);
            assert!(target.data_is_empty());
            let size = u64::from_le_bytes(bytes.try_into().unwrap()) as usize;
            assert!(matches!(size, 112 | 165 | 297));
            assert!(target.lamports() >= Rent::default().minimum_balance(size));
            // A host AccountInfo has no SBF allocator prefix. Give each
            // allocation its own backing slice instead of using resize.
            *target.try_borrow_mut_data()? = Box::leak(vec![0; size].into_boxed_slice());
        }
        ([1, 0, 0, 0, owner @ ..], [target]) => {
            assert_eq!(*target.owner, system_program::ID);
            let new_owner = Pubkey::new_from_array(owner.try_into().unwrap());
            assert!(new_owner == LOCAL || new_owner == spl_token_2022::ID);
            target.assign(&new_owner);
        }
        _ => return Err(BAD),
    }
    Ok(())
}

fn token_call(data: &[u8], a: &[AccountInfo]) -> ProgramResult {
    match (TokenInstruction::unpack(data)?, a) {
        (TokenInstruction::InitializeAccount3 { owner }, [target, mint]) => {
            assert_eq!(*target.owner, spl_token_2022::ID);
            assert!(target.try_borrow_data()?.iter().all(|v| *v == 0));
            assert_eq!(Mint::unpack(&mint.try_borrow_data()?)?.decimals, 9);
            TokenAccount::pack(
                TokenAccount {
                    owner,
                    mint: *mint.key,
                    state: AccountState::Initialized,
                    ..TokenAccount::default()
                },
                &mut target.try_borrow_mut_data()?,
            )?;
        }
        #[cfg(all(feature = "classic", feature = "flex"))]
        (TokenInstruction::BurnChecked { amount, decimals }, [from, mint, authority]) => {
            let mut m = Mint::unpack(&mint.try_borrow_data()?)?;
            let mut t = token_state(from)?;
            assert_eq!(m.decimals, decimals);
            assert_eq!(t.mint, *mint.key);
            assert_eq!(t.owner, *authority.key);
            m.supply = sub(m.supply, amount)?;
            t.amount = sub(t.amount, amount)?;
            Mint::pack(m, &mut mint.try_borrow_mut_data()?)?;
            TokenAccount::pack(t, &mut from.try_borrow_mut_data()?)?;
        }
        (TokenInstruction::MintToChecked { amount, decimals }, [mint, target, authority]) => {
            let mut m = Mint::unpack(&mint.try_borrow_data()?)?;
            assert_eq!(m.mint_authority, COption::Some(*authority.key));
            assert_eq!(m.decimals, decimals);
            let mut t = token_state(target)?;
            assert_eq!(t.mint, *mint.key);
            m.supply = add(m.supply, amount)?;
            t.amount = add(t.amount, amount)?;
            Mint::pack(m, &mut mint.try_borrow_mut_data()?)?;
            TokenAccount::pack(t, &mut target.try_borrow_mut_data()?)?;
        }
        (TokenInstruction::TransferChecked { amount, decimals }, [from, mint, to, authority]) => {
            assert_eq!(Mint::unpack(&mint.try_borrow_data()?)?.decimals, decimals);
            let mut f = token_state(from)?;
            let mut t = token_state(to)?;
            assert_eq!(f.owner, *authority.key);
            assert_eq!(f.mint, *mint.key);
            assert_eq!(t.mint, *mint.key);
            f.amount = sub(f.amount, amount)?;
            t.amount = add(t.amount, amount)?;
            TokenAccount::pack(f, &mut from.try_borrow_mut_data()?)?;
            TokenAccount::pack(t, &mut to.try_borrow_mut_data()?)?;
        }
        _ => return Err(BAD),
    }
    Ok(())
}

impl SyscallStubs for Stub {
    fn sol_get_stack_height(&self) -> u64 {
        1
    }
    fn sol_get_clock_sysvar(&self, dst: *mut u8) -> u64 {
        // SAFETY: Clock::get passes the pointer to its own Clock return slot.
        unsafe {
            dst.cast::<Clock>().write_unaligned(Clock {
                slot: SLOT,
                unix_timestamp: (DAY * 86400 + 300) as i64,
                ..Clock::default()
            })
        };
        0
    }
    fn sol_get_rent_sysvar(&self, dst: *mut u8) -> u64 {
        // SAFETY: Rent::get passes the pointer to its own Rent return slot.
        unsafe { dst.cast::<Rent>().write_unaligned(Rent::default()) };
        0
    }
    fn sol_invoke_signed(
        &self,
        ix: &Instruction,
        infos: &[AccountInfo],
        seeds: &[&[&[u8]]],
    ) -> ProgramResult {
        let (program, a) = infos.split_last().ok_or(BAD)?;
        assert!(program.executable && *program.key == ix.program_id);
        let pdas: Vec<_> = seeds
            .iter()
            .map(|s| Pubkey::create_program_address(s, &LOCAL).unwrap())
            .collect();
        assert_eq!(ix.accounts.len(), a.len());
        for (m, info) in ix.accounts.iter().zip(a) {
            assert_eq!(m.pubkey, *info.key);
            assert!(!m.is_writable || info.is_writable);
            assert!(!m.is_signer || info.is_signer || pdas.contains(info.key));
        }
        if ix.program_id == system_program::ID {
            system_call(&ix.data, a)
        } else if ix.program_id == spl_token_2022::ID {
            token_call(&ix.data, a)
        } else {
            Err(BAD)
        }
    }
}

// Independent mutable backing for each synthetic account. AccountInfo clones
// share lamports and data through Rc<RefCell<_>> as in the program ABI.
fn info(
    key: Pubkey,
    owner: Pubkey,
    lamports: u64,
    bytes: Vec<u8>,
    signed: bool,
    writable: bool,
    executable: bool,
) -> A {
    AccountInfo::new(
        Box::leak(Box::new(key)),
        signed,
        writable,
        Box::leak(Box::new(lamports)),
        Box::leak(bytes.into_boxed_slice()),
        Box::leak(Box::new(owner)),
        executable,
    )
}
fn empty(key: Pubkey) -> A {
    info(key, system_program::ID, 0, vec![], false, true, false)
}
fn mock_user(key: Pubkey, lamports: u64) -> A {
    info(key, system_program::ID, lamports, vec![], true, true, false)
}
fn program(key: Pubkey) -> A {
    info(
        key,
        solana_sdk_ids::bpf_loader::ID,
        1,
        vec![],
        false,
        false,
        true,
    )
}
fn address(seeds: &[&[u8]]) -> Pubkey {
    Pubkey::find_program_address(seeds, &LOCAL).0
}
fn call(accounts: &[A], op: Action) -> ProgramResult {
    process_instruction(&LOCAL, accounts, &borsh::to_vec(&op).unwrap())
}
fn settings(name: &str, default: u64) -> u64 {
    let value = match std::env::var(name) {
        Ok(s) => s.parse().unwrap(),
        Err(std::env::VarError::NotPresent) => default,
        Err(_) => panic!("bad input"),
    };
    assert!(value > 0);
    value
}
fn price(x: u64, y: u64, incoming: u64) -> (u64, u64) {
    let fee = incoming.div_ceil(100);
    let net = u128::from(incoming - fee);
    let out = (u128::from(y) * net / (u128::from(x) + net)) as u64;
    assert!(out > 0 && out < y);
    (fee, out)
}
fn reserves(pool: &A, vault: &A, held: &A, backed: u64, n: u64, t: u64, trades: u64) {
    let bytes = pool.try_borrow_data().unwrap();
    assert_eq!(bytes.len(), 112);
    let field = |offset| u64::from_le_bytes(bytes[offset..offset + 8].try_into().unwrap());
    #[cfg(not(feature = "flex"))]
    assert_eq!(&bytes[..8], b"SCSOLAM1");
    #[cfg(feature = "flex")]
    assert_eq!(&bytes[..8], b"SCSOLAM2");
    assert_eq!((field(88), field(96), field(104)), (n, t, trades));
    assert_eq!(pool.lamports(), n + field(80));
    assert_eq!(token_state(vault).unwrap().amount, t);
    assert_eq!(token_state(held).unwrap().amount, backed - t);
}

#[cfg(feature = "classic")]
#[test]
fn full_size_seed_buy_sell() {
    let _restore = Restore(Some(set_syscall_stubs(Box::new(Stub))));
    assert!(ON_CLASSIC);
    let native = settings("SOL_PAIR_NATIVE_RAW", 100_000_000_000_000);
    let backed = settings("SOL_PAIR_BACKED_RAW", BACKING);
    let buy = settings("SOL_PAIR_BUY_RAW", native / 100);
    let rent = |size| Rent::default().minimum_balance(size);
    let pool_rent = rent(112) + rent(165);
    let issue_rent = rent(297) + rent(165);
    let reserve = rent(0) + 100_000;
    let creator = mock_user(
        Pubkey::new_from_array([3; 32]),
        native + buy + pool_rent + reserve,
    );
    // These fixed public roles are fixtures only. No signer material is used.
    let payer = mock_user(
        solana_program::pubkey!("DGupYKxLtnHNX2FyyXFq9EBgW48JSYfhuCmX8nEyaDRu"),
        issue_rent + reserve,
    );
    let old = mock_user(
        solana_program::pubkey!("ChEg46nJrwJcXwP2yA11pUQuQVerCfjYi7aqJi86GLiA"),
        reserve,
    );
    let cfg = Config {
        magic: CFG,
        creator: *old.key,
        cap: TRIAL,
        limit: TRIAL,
        daily: TRIAL,
        outstanding: 0,
        day: DAY,
        settled: TRIAL,
        flags: INITIAL,
    };
    let registry = info(
        config_key(&LOCAL),
        LOCAL,
        rent(89),
        borsh::to_vec(&cfg).unwrap(),
        false,
        true,
        false,
    );
    let mut mint_data = vec![0; Mint::LEN];
    Mint::pack(
        Mint {
            mint_authority: COption::Some(*registry.key),
            supply: 0,
            decimals: 9,
            is_initialized: true,
            freeze_authority: COption::None,
        },
        &mut mint_data,
    )
    .unwrap();
    let mint = info(
        address(&[b"sol-mint", registry.key.as_ref()]),
        spl_token_2022::ID,
        rent(Mint::LEN),
        mint_data,
        false,
        true,
        false,
    );
    let holding = empty(address(&[
        b"holding",
        mint.key.as_ref(),
        creator.key.as_ref(),
    ]));
    let pool = empty(address(&[b"pool", mint.key.as_ref()]));
    let vault = empty(address(&[b"tokens", mint.key.as_ref()]));
    let token = program(spl_token_2022::ID);
    let sys = program(system_program::ID);
    let members: Vec<_> = MEMBERS[..3]
        .iter()
        .map(|k| info(*k, system_program::ID, 0, vec![], true, false, false))
        .collect();
    let mut migrate = vec![
        payer.clone(),
        registry.clone(),
        mint.clone(),
        old.clone(),
        creator.clone(),
        pool.clone(),
    ];
    migrate.extend_from_slice(&members);
    for i in [2usize, 3, 4, 5] {
        migrate[i].is_writable = false;
    }
    let mut sysvar = vec![1, 0, 4, 0];
    sysvar.extend_from_slice(&((migrate.len() + 1) as u16).to_le_bytes());
    for a in &migrate {
        sysvar.push(u8::from(a.is_signer) | u8::from(a.is_writable) << 1);
        sysvar.extend_from_slice(a.key.as_ref());
    }
    sysvar.push(0);
    sysvar.extend_from_slice(solana_sdk_ids::sysvar::instructions::ID.as_ref());
    sysvar.extend_from_slice(LOCAL.as_ref());
    sysvar.extend_from_slice(&[1, 0, 7, 0, 0]);
    migrate.push(info(
        solana_sdk_ids::sysvar::instructions::ID,
        solana_sdk_ids::sysvar::ID,
        0,
        sysvar,
        false,
        false,
        false,
    ));
    for i in [0usize, 3, 4, 6, 7, 8] {
        let mut unsigned = migrate.clone();
        unsigned[i].is_signer = false;
        assert!(call(&unsigned, Action::Migrate).is_err());
    }
    migrate.last().unwrap().try_borrow_mut_data().unwrap()[0] = 2;
    assert!(call(&migrate, Action::Migrate).is_err());
    migrate.last().unwrap().try_borrow_mut_data().unwrap()[0] = 1;
    call(&migrate, Action::Migrate).unwrap();
    assert!(call(&migrate, Action::Migrate).is_err());
    let cfg: Config = read(&registry, &LOCAL).unwrap();
    assert_eq!(
        (
            cfg.creator,
            cfg.flags,
            cfg.outstanding,
            cfg.day,
            cfg.settled
        ),
        (*creator.key, INITIAL, 0, DAY, TRIAL)
    );
    assert_eq!(
        (cfg.cap, cfg.limit, cfg.daily),
        (upgrade::CAP, upgrade::LIMIT, upgrade::CAP)
    );
    assert!(cfg.settled + backed <= cfg.daily);
    let pause = |flags| {
        let mut a = vec![payer.clone(), registry.clone()];
        a.extend_from_slice(&members);
        call(&a, Action::Pause { flags }).unwrap();
    };
    let proof = make_event(false, *creator.key, backed, 3, 100).unwrap();
    let claim = empty(address(&[
        b"claim",
        registry.key.as_ref(),
        proof.source_event.as_ref(),
    ]));
    let mut issue = vec![
        payer.clone(),
        registry.clone(),
        mint.clone(),
        claim.clone(),
        creator.clone(),
        sys.clone(),
        holding.clone(),
        token.clone(),
    ];
    issue.extend_from_slice(&members);
    issue[4].is_signer = false;
    issue[4].is_writable = false;
    assert!(call(&issue, Action::Settle(proof.clone())).is_err());
    #[cfg(feature = "depth")]
    {
        for flags in [
            0,
            PRIVATE | STOP_MARKET,
            PRIVATE | STOP_NEW,
            PRIVATE | STOP_SETTLEMENT,
        ] {
            pause(flags);
            let oversized = make_event(false, *creator.key, upgrade::LIMIT + 1, 3, 100).unwrap();
            assert!(call(&issue, Action::Settle(oversized)).is_err());
        }
        pause(PRIVATE);
        let excess = make_event(false, *creator.key, upgrade::OPENING_LIMIT + 1, 3, 100).unwrap();
        assert!(call(&issue, Action::Settle(excess)).is_err());
        let later = make_event(false, *creator.key, upgrade::LIMIT + 1, 4, 100).unwrap();
        let mut bad = issue.clone();
        bad[3] = empty(address(&[
            b"claim",
            registry.key.as_ref(),
            later.source_event.as_ref(),
        ]));
        assert!(call(&bad, Action::Settle(later)).is_err());
        assert_eq!(supply(&mint, &registry, 0).unwrap(), 0);
        assert!(claim.data_is_empty() && holding.data_is_empty() && bad[3].data_is_empty());
        assert_eq!(payer.lamports(), issue_rent + reserve);
    }
    pause(PRIVATE);
    let retired = make_event(false, *creator.key, backed, 1, 100).unwrap();
    let mut bad = issue.clone();
    bad[3] = empty(address(&[
        b"claim",
        registry.key.as_ref(),
        retired.source_event.as_ref(),
    ]));
    assert!(call(&bad, Action::Settle(retired)).is_err());
    call(&issue, Action::Settle(proof.clone())).unwrap();
    assert_eq!(
        claim.try_borrow_data().unwrap().as_ref(),
        borsh::to_vec(&proof).unwrap()
    );
    assert_eq!(payer.lamports(), reserve);
    assert_eq!(token_state(&holding).unwrap().amount, backed);
    assert!(call(&issue, Action::Settle(proof)).is_err());
    let mut mint_ro = mint.clone();
    mint_ro.is_writable = false;
    let mut registry_ro = registry.clone();
    registry_ro.is_writable = false;
    let market = [
        creator.clone(),
        registry_ro,
        pool.clone(),
        mint_ro,
        vault.clone(),
        holding.clone(),
        token,
        sys,
    ];
    let deadline = SLOT + 120;
    let seed = || Action::Seed {
        tokens: backed,
        liquidity: native,
        deadline,
    };
    pause(PRIVATE | STOP_MARKET);
    assert!(call(&market, seed()).is_err());
    assert!(pool.data_is_empty() && vault.data_is_empty());
    pause(PRIVATE);
    call(&market, seed()).unwrap();
    assert!(call(&market, seed()).is_err());
    reserves(&pool, &vault, &holding, backed, native, backed, 0);
    assert_eq!(creator.lamports(), reserve + buy);
    let (buy_fee, received) = price(native, backed, buy);
    let bid = |minimum| Action::Buy {
        amount: buy,
        minimum,
        deadline,
    };
    pause(PRIVATE | STOP_MARKET);
    assert!(call(&market, bid(received)).is_err());
    reserves(&pool, &vault, &holding, backed, native, backed, 0);
    pause(PRIVATE);
    assert!(call(&market, bid(received + 1)).is_err());
    call(&market, bid(received)).unwrap();
    let after_n = native + buy;
    let after_t = backed - received;
    reserves(&pool, &vault, &holding, backed, after_n, after_t, 1);
    assert_eq!(creator.lamports(), reserve);
    assert!(u128::from(after_n) * u128::from(after_t) >= u128::from(native) * u128::from(backed));
    let (sell_fee, payout) = price(after_t, after_n, received);
    let ask = |minimum| Action::Sell {
        amount: received,
        minimum,
        deadline,
    };
    pause(PRIVATE | STOP_MARKET);
    assert!(call(&market, ask(payout)).is_err());
    reserves(&pool, &vault, &holding, backed, after_n, after_t, 1);
    pause(PRIVATE);
    assert!(call(&market, ask(payout + 1)).is_err());
    call(&market, ask(payout)).unwrap();
    let final_native = after_n - payout;
    reserves(&pool, &vault, &holding, backed, final_native, backed, 2);
    assert_eq!(creator.lamports(), reserve + payout);
    assert!(
        payout < buy
            && u128::from(final_native) * u128::from(backed)
                >= u128::from(after_n) * u128::from(after_t)
    );
    pause(INITIAL);
    assert!(call(&market, bid(1)).is_err());
    let last: Config = read(&registry, &LOCAL).unwrap();
    assert_eq!(
        (last.flags, last.outstanding, last.settled),
        (INITIAL, backed, TRIAL + backed)
    );
    assert_eq!(supply(&mint, &registry, last.outstanding).unwrap(), backed);
    println!("SOL_PAIR_REHEARSAL {{\"seedNative\":{native},\"seedBacked\":{backed},\"issueRent\":{issue_rent},\"poolRent\":{pool_rent},\"buyNative\":{buy},\"buyFee\":{buy_fee},\"buyReceived\":{received},\"afterBuyNative\":{after_n},\"afterBuyBacked\":{after_t},\"sellBacked\":{received},\"sellFee\":{sell_fee},\"sellReceived\":{payout},\"finalNative\":{final_native},\"finalBacked\":{backed},\"roundTripCost\":{},\"trades\":2,\"flags\":15}}",buy-payout);
    #[cfg(feature = "flex")]
    {
        // Exercise a third-party purchase and a tiny unsolicited transfer to
        // the vault. Its untracked unit, the third party's remaining balance
        // and the pool's native donation must all survive a complete exit.
        pause(0);
        let stranger = mock_user(
            Pubkey::new_from_array([6; 32]),
            reserve + buy + rent(165) + rent(297),
        );
        let stranger_holding = empty(address(&[
            b"holding",
            mint.key.as_ref(),
            stranger.key.as_ref(),
        ]));
        let mut other = market.clone();
        other[0] = stranger.clone();
        other[5] = stranger_holding.clone();
        let (_, third_out) = price(final_native, backed, buy);
        assert!(third_out > 1);
        call(&other, bid(third_out)).unwrap();
        assert_eq!(token_state(&stranger_holding).unwrap().amount, third_out);
        let donation = token::transfer_checked(
            &spl_token_2022::ID,
            stranger_holding.key,
            mint.key,
            vault.key,
            stranger.key,
            &[],
            1,
            9,
        )
        .unwrap();
        invoke(
            &donation,
            &[
                stranger_holding.clone(),
                mint.clone(),
                vault.clone(),
                stranger.clone(),
                market[6].clone(),
            ],
        )
        .unwrap();
        transfer(&stranger, &pool, &market[7], 37).unwrap();
        let stranger_native = stranger.lamports();
        let n = final_native + buy;
        let t = backed - third_out;
        let exit = |bps, min_native, min_tokens, deadline| Action::Withdraw {
            bps,
            min_native,
            min_tokens,
            deadline,
        };
        let wire = borsh::to_vec(&exit(2500, n / 4, t / 4, deadline)).unwrap();
        assert_eq!((wire[0], wire.len()), (8, 33));
        for (bytes, v) in wire[1..]
            .chunks_exact(8)
            .zip([2500, n / 4, t / 4, deadline])
        {
            assert_eq!(bytes, v.to_le_bytes());
        }
        assert!(Action::try_from_slice(&wire[..32]).is_err());
        let mut long = wire.clone();
        long.push(0);
        assert!(Action::try_from_slice(&long).is_err());
        assert!(call(&other, exit(10000, 1, 1, deadline)).is_err());
        let mut no_signature = market.clone();
        no_signature[0].is_signer = false;
        assert!(call(&no_signature, exit(10000, 1, 1, deadline)).is_err());
        let mut redirected = market.clone();
        redirected[5] = stranger_holding.clone();
        assert!(call(&redirected, exit(10000, 1, 1, deadline)).is_err());
        for who in [payer.clone(), old.clone(), members[0].clone()] {
            let mut forbidden = market.clone();
            forbidden[0] = who;
            forbidden[0].is_writable = true;
            forbidden[5] = empty(address(&[
                b"holding",
                mint.key.as_ref(),
                forbidden[0].key.as_ref(),
            ]));
            assert!(call(&forbidden, exit(10000, 1, 1, deadline)).is_err());
        }
        pause(INITIAL);
        let before_cfg = registry.try_borrow_data().unwrap().to_vec();
        let before_mint = mint.try_borrow_data().unwrap().to_vec();
        let before_pool = pool.try_borrow_data().unwrap().to_vec();
        let original_balance = creator.lamports();
        let mut account_set = market.clone();
        // A closed empty creator holding can be recreated at the canonical PDA.
        assert_eq!(token_state(&holding).unwrap().amount, 0);
        let replacement = empty(*holding.key);
        account_set[5] = replacement.clone();
        for invalid in [
            exit(0, 1, 1, deadline),
            exit(10001, 1, 1, deadline),
            exit(2500, 0, 1, deadline),
            exit(2500, 1, 0, deadline),
            exit(2500, n / 4 + 1, 1, deadline),
            exit(2500, 1, t / 4 + 1, deadline),
            exit(2500, 1, 1, SLOT - 1),
            exit(2500, 1, 1, SLOT + 151),
        ] {
            assert!(call(&account_set, invalid).is_err());
        }
        assert!(replacement.data_is_empty());
        assert_eq!(pool.try_borrow_data().unwrap().as_ref(), before_pool);
        assert_eq!(creator.lamports(), original_balance);
        let get_reserves = || {
            let data = pool.try_borrow_data().unwrap();
            let read = |j| u64::from_le_bytes(data[j..j + 8].try_into().unwrap());
            assert_eq!(&data[..8], b"SCSOLAM2");
            assert_eq!(read(104), 3);
            (read(88), read(96))
        };
        assert_eq!(get_reserves(), (n, t));
        let (part_n, part_t) = (n / 4, t / 4);
        call(&account_set, exit(2500, part_n, part_t, deadline)).unwrap();
        assert_eq!(get_reserves(), (n - part_n, t - part_t));
        assert_eq!(creator.lamports(), original_balance - rent(165) + part_n);
        assert_eq!(token_state(&replacement).unwrap().amount, part_t);
        assert_eq!(token_state(&vault).unwrap().amount, t - part_t + 1);
        assert_eq!(pool.lamports(), rent(112) + 37 + n - part_n);
        call(&account_set, exit(10000, n - part_n, t - part_t, deadline)).unwrap();
        assert_eq!(get_reserves(), (0, 0));
        assert_eq!(creator.lamports(), original_balance - rent(165) + n);
        assert_eq!(token_state(&replacement).unwrap().amount, t);
        assert_eq!(token_state(&vault).unwrap().amount, 1);
        assert_eq!(vault.lamports(), rent(165));
        assert_eq!(pool.lamports(), rent(112) + 37);
        assert_eq!(stranger.lamports(), stranger_native);
        assert_eq!(
            token_state(&stranger_holding).unwrap().amount,
            third_out - 1
        );
        assert_eq!(registry.try_borrow_data().unwrap().as_ref(), before_cfg);
        assert_eq!(mint.try_borrow_data().unwrap().as_ref(), before_mint);
        assert_eq!(t + (third_out - 1) + 1, backed);
        assert!(call(&account_set, exit(10000, 1, 1, deadline)).is_err());
        pause(0);
        assert!(call(&account_set, bid(1)).is_err());
        assert!(call(&account_set, ask(1)).is_err());
        assert!(call(&account_set, exit(10000, 1, 1, deadline)).is_err());
        assert!(call(&account_set, seed()).is_err());
        assert_eq!(get_reserves(), (0, 0));
        pause(INITIAL);
        println!("SOL_PAIR_EXIT {{\"flags\":15,\"trades\":3,\"thirdPartyBuyNative\":{buy},\"thirdPartyReceived\":{third_out},\"thirdPartyHeld\":{},\"trackedNative\":{n},\"trackedBacked\":{t},\"partialBps\":2500,\"partialNative\":{part_n},\"partialBacked\":{part_t},\"remainingNativeWithdrawn\":{},\"remainingBackedWithdrawn\":{},\"creatorHoldingRent\":{},\"excludedNative\":37,\"excludedBacked\":1,\"finalNative\":0,\"finalBacked\":0,\"mintSupply\":{backed},\"noReopen\":true}}",third_out-1,n-part_n,t-part_t,rent(165));
        // Independently verify that closing the pool does not revoke another
        // holder's ability to burn once bridge returns are enabled again.
        pause(STOP_MARKET);
        let burn_amount = (third_out - 1).min(upgrade::LIMIT);
        let burn = make_event(true, *stranger.key, burn_amount, 11, SLOT).unwrap();
        let marker = empty(burn.source_event);
        let send = [
            stranger.clone(),
            registry.clone(),
            mint.clone(),
            marker.clone(),
            market[7].clone(),
            stranger_holding.clone(),
            market[6].clone(),
            migrate.last().unwrap().clone(),
        ];
        call(
            &send,
            Action::Send {
                amount: burn_amount,
                nonce: 11,
                deadline,
            },
        )
        .unwrap();
        assert_eq!(
            *marker.try_borrow_data().unwrap(),
            borsh::to_vec(&burn).unwrap().as_slice()
        );
        let after_burn: Config = read(&registry, &LOCAL).unwrap();
        assert_eq!(after_burn.outstanding, backed - burn_amount);
        assert_eq!(
            supply(&mint, &registry, after_burn.outstanding).unwrap(),
            backed - burn_amount
        );
        assert_eq!(
            token_state(&stranger_holding).unwrap().amount,
            third_out - 1 - burn_amount
        );
        assert_eq!(token_state(&replacement).unwrap().amount, t);
        assert_eq!(token_state(&vault).unwrap().amount, 1);
        assert_eq!(get_reserves(), (0, 0));
        pause(INITIAL);
        println!("SOL_PAIR_POST_EXIT_BURN {{\"amount\":{burn_amount},\"outstandingAfterBurn\":{},\"flags\":15}}",after_burn.outstanding);
        // Private recovery after the last holder leaves. Only the creator's
        // balance may be returned, in independent ordinary events.
        pause(PRIVATE | STOP_MARKET);
        let chunks = t.div_ceil(upgrade::LIMIT);
        let mut left = t;
        for i in 0..chunks {
            let amount = left.min(upgrade::LIMIT);
            let nonce = 4 + i;
            let proof = make_event(true, *creator.key, amount, nonce, SLOT).unwrap();
            let mut user = send.clone();
            user[0] = creator.clone();
            user[3] = empty(proof.source_event);
            user[5] = replacement.clone();
            call(
                &user,
                Action::Send {
                    amount,
                    nonce,
                    deadline,
                },
            )
            .unwrap();
            assert_eq!(
                *user[3].try_borrow_data().unwrap(),
                borsh::to_vec(&proof).unwrap().as_slice()
            );
            left -= amount;
            assert_eq!(token_state(&replacement).unwrap().amount, left);
        }
        let pending = backed - burn_amount - t;
        assert_eq!(left, 0);
        assert_eq!(
            read::<Config>(&registry, &LOCAL).unwrap().outstanding,
            pending
        );
        assert_eq!(supply(&mint, &registry, pending).unwrap(), pending);
        assert_eq!(token_state(&vault).unwrap().amount, 1);
        pause(INITIAL);
        println!("SOL_PAIR_PROVIDER_BURN {{\"amount\":{t},\"events\":{chunks},\"remainingSupply\":{pending},\"flags\":15}}");
    }
}

#[cfg(not(feature = "classic"))]
#[test]
fn migrate_and_back_native_sol() {
    let _restore = Restore(Some(set_syscall_stubs(Box::new(Stub))));
    let n = settings("SOL_PAIR_BACKED_RAW", BACKING);
    let rent = |size| Rent::default().minimum_balance(size);
    let creator = mock_user(Pubkey::new_from_array([3; 32]), rent(0) + rent(297) + n);
    #[cfg(feature = "flex")]
    let redeem = settings("SOL_PAIR_PROVIDER_RAW", n);
    #[cfg(not(feature = "flex"))]
    let redeem = n;
    assert!(redeem <= n);
    let chunks = redeem.div_ceil(upgrade::LIMIT);
    assert!(n <= upgrade::CAP);
    let payer = mock_user(
        solana_program::pubkey!("DaiDKYhwws28Yi8gAPKV5pji3SivSa6UXLR51W5NZTXK"),
        chunks * rent(297) + rent(0),
    );
    let old = mock_user(upgrade::OLD, rent(0));
    let cfg = Config {
        magic: CFG,
        creator: *old.key,
        cap: TRIAL,
        limit: TRIAL,
        daily: TRIAL,
        outstanding: 0,
        day: DAY,
        settled: TRIAL,
        flags: INITIAL,
    };
    let config = info(
        config_key(&LOCAL),
        LOCAL,
        rent(89),
        borsh::to_vec(&cfg).unwrap(),
        false,
        true,
        false,
    );
    let custody = info(
        address(&[b"vault", config.key.as_ref()]),
        LOCAL,
        rent(16),
        borsh::to_vec(&Custody {
            magic: SAFE,
            floor: rent(16),
        })
        .unwrap(),
        false,
        true,
        false,
    );
    let sys = program(system_program::ID);
    let committee: Vec<_> = MEMBERS[..3]
        .iter()
        .map(|k| info(*k, system_program::ID, 0, vec![], true, false, false))
        .collect();
    let single = info(
        solana_sdk_ids::sysvar::instructions::ID,
        solana_sdk_ids::sysvar::ID,
        0,
        vec![1, 0, 4, 0, 0, 0],
        false,
        false,
        false,
    );
    let mut migration = vec![
        payer.clone(),
        config.clone(),
        custody.clone(),
        old,
        creator.clone(),
    ];
    migration.extend_from_slice(&committee);
    migration.push(single.clone());
    let mut pause = vec![payer.clone(), config.clone()];
    pause.extend_from_slice(&committee);
    assert!(call(&pause, Action::Pause { flags: PRIVATE }).is_err());
    let mut no_consent = migration.clone();
    no_consent[4].is_signer = false;
    assert!(call(&no_consent, Action::Migrate).is_err());
    call(&migration, Action::Migrate).unwrap();
    let after: Config = read(&config, &LOCAL).unwrap();
    assert!(
        upgrade::migrated(&after)
            && after.flags == 15
            && after.day == DAY
            && after.settled == TRIAL
    );
    assert!(call(&migration, Action::Migrate).is_err());
    let lock = make_event(false, *creator.key, n, 3, SLOT).unwrap();
    let event = empty(lock.source_event);
    let send = vec![
        creator.clone(),
        config.clone(),
        custody.clone(),
        event.clone(),
        sys.clone(),
        single,
    ];
    let deposit = || Action::Send {
        amount: n,
        nonce: 3,
        deadline: SLOT + 120,
    };
    assert!(call(&send, deposit()).is_err());
    #[cfg(feature = "depth")]
    {
        let excess = |amount, nonce| Action::Send {
            amount,
            nonce,
            deadline: SLOT + 120,
        };
        for flags in [
            0,
            PRIVATE | STOP_MARKET,
            PRIVATE | STOP_NEW,
            PRIVATE | STOP_SETTLEMENT,
        ] {
            call(&pause, Action::Pause { flags }).unwrap();
            assert!(call(&send, excess(upgrade::LIMIT + 1, 3)).is_err());
        }
        call(&pause, Action::Pause { flags: PRIVATE }).unwrap();
        assert!(call(&send, excess(upgrade::OPENING_LIMIT + 1, 3)).is_err());
        let mut later = send.clone();
        later[3] = empty(
            make_event(false, *creator.key, n, 4, SLOT)
                .unwrap()
                .source_event,
        );
        assert!(call(&later, excess(upgrade::LIMIT + 1, 4)).is_err());
        assert!(event.data_is_empty() && later[3].data_is_empty());
        assert_eq!(creator.lamports(), rent(0) + rent(297) + n);
        assert_eq!(custody.lamports(), rent(16));
    }
    call(&pause, Action::Pause { flags: PRIVATE }).unwrap();
    call(&send, deposit()).unwrap();
    assert_eq!(custody.lamports(), rent(16) + n);
    assert_eq!(creator.lamports(), rent(0));
    assert_eq!(
        *event.try_borrow_data().unwrap(),
        borsh::to_vec(&lock).unwrap().as_slice()
    );
    assert!(call(&send, deposit()).is_err());
    // The opening exception never applies to returns. Even if no pool
    // was seeded, every return must be broken into <=2 SOL events.
    let claim_accounts = |burn: &Event| {
        let claim = empty(address(&[
            b"claim",
            config.key.as_ref(),
            burn.source_event.as_ref(),
        ]));
        let mut release = vec![
            payer.clone(),
            config.clone(),
            custody.clone(),
            claim,
            creator.clone(),
            sys.clone(),
        ];
        release[4].is_signer = false;
        release.extend_from_slice(&committee);
        release
    };
    if n > upgrade::LIMIT {
        let oversized = make_event(true, *creator.key, n, 3, SLOT).unwrap();
        let release = claim_accounts(&oversized);
        assert!(call(&release, Action::Settle(oversized)).is_err());
        assert!(release[3].data_is_empty());
        assert_eq!(custody.lamports(), rent(16) + n);
    }
    // Stop trading while continuing to settle legitimate holder returns.
    call(
        &pause,
        Action::Pause {
            flags: PRIVATE | STOP_MARKET | STOP_NEW,
        },
    )
    .unwrap();
    let retained = n - redeem;
    let mut remaining = n;
    for i in 0..chunks {
        let part = (remaining - retained).min(upgrade::LIMIT);
        let burn = make_event(true, *creator.key, part, 4 + i, SLOT).unwrap();
        let release = claim_accounts(&burn);
        call(&release, Action::Settle(burn.clone())).unwrap();
        remaining -= part;
        assert_eq!(custody.lamports(), rent(16) + remaining);
        assert_eq!(creator.lamports(), rent(0) + n - remaining);
        assert_eq!(
            *release[3].try_borrow_data().unwrap(),
            borsh::to_vec(&burn).unwrap().as_slice()
        );
        assert!(call(&release, Action::Settle(burn)).is_err());
    }
    assert_eq!(payer.lamports(), rent(0));
    assert_eq!(remaining, retained);
    // A provider exit cannot reopen the permanently consumed initial nonce.
    call(&pause, Action::Pause { flags: PRIVATE }).unwrap();
    assert!(call(&send, deposit()).is_err());
    assert_eq!(custody.lamports(), rent(16) + retained);
    call(&pause, Action::Pause { flags: INITIAL }).unwrap();
    let end: Config = read(&config, &LOCAL).unwrap();
    assert_eq!(
        (end.outstanding, end.settled, end.flags),
        (retained, redeem + TRIAL, INITIAL)
    );
    println!("SOL_PAIR_RELEASE {{\"amount\":{redeem},\"events\":{chunks},\"retained\":{retained},\"flags\":15}}");
}
