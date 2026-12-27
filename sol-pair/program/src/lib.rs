#![allow(unexpected_cfgs)]
// Two separately compiled program identities. Only the Classic build contains
// the SOL representation and AMM. Neither build has authority over SOLC or CCAT.
#![cfg_attr(not(feature = "classic"), allow(dead_code, unused_imports))]
use borsh::{BorshDeserialize, BorshSerialize};
use solana_program::{
    account_info::AccountInfo,
    clock::Clock,
    entrypoint::ProgramResult,
    program::{invoke, invoke_signed},
    program_error::ProgramError,
    program_option::COption,
    program_pack::Pack,
    pubkey::Pubkey,
    rent::Rent,
    sysvar::Sysvar,
};
use solana_sdk_ids::system_program;
use solana_system_interface::instruction as system;
use spl_token_2022::{
    instruction as token,
    state::{Account as TokenAccount, AccountState, Mint},
};
solana_program::entrypoint!(process_instruction);
const BAD: ProgramError = ProgramError::InvalidAccountData;
const SOLANA: Pubkey = solana_program::pubkey!("5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d");
const CLASSIC: Pubkey = solana_program::pubkey!("DnysGa3U88dFuyTKMS9JzoP1sWRpJATw5GvcBYunrGPd");
const MEMBERS: [Pubkey; 5] = [
    solana_program::pubkey!("3NYhpidpbCb4pWpsyCGBGG5A4WeMY53dB6p26rTVvxux"),
    solana_program::pubkey!("FQgyPqjAMvjgXeBgottNN3i1D8pL6zi1MVSTs1i9BYvV"),
    solana_program::pubkey!("DLfa2NY5swfT5fhD1Fq4d7Ugo88dv5ASgMmNbM1wvvde"),
    solana_program::pubkey!("AbTT3p32VSr3ei7DW3HG38snFbmMfMHym6YEPPW8CNnK"),
    solana_program::pubkey!("FenLFuwbpAS4gbbQ5J3iAwftdecTtX7fEcakynSEkZo8"),
];
fn add(a: u64, b: u64) -> Result<u64, ProgramError> {
    a.checked_add(b).ok_or(ProgramError::ArithmeticOverflow)
}
fn sub(a: u64, b: u64) -> Result<u64, ProgramError> {
    a.checked_sub(b).ok_or(ProgramError::InsufficientFunds)
}
fn signer(user: &AccountInfo) -> ProgramResult {
    if !user.is_signer || !valid_user(user.key) {
        return Err(ProgramError::MissingRequiredSignature);
    }
    if user.executable
        || *user.owner != system_program::ID
        || !user.data_is_empty()
        || !user.is_writable
    {
        return Err(BAD);
    }
    Ok(())
}
fn pda(account: &AccountInfo, seeds: &[&[u8]], program: &Pubkey) -> Result<u8, ProgramError> {
    let (key, bump) = Pubkey::find_program_address(seeds, program);
    if *account.key != key {
        return Err(ProgramError::InvalidSeeds);
    }
    Ok(bump)
}
fn read<T: BorshDeserialize>(account: &AccountInfo, program: &Pubkey) -> Result<T, ProgramError> {
    if account.owner != program || account.executable {
        return Err(ProgramError::IllegalOwner);
    }
    T::try_from_slice(&account.try_borrow_data()?).map_err(|_| BAD)
}
fn write<T: BorshSerialize>(account: &AccountInfo, state: &T) -> ProgramResult {
    if !account.is_writable {
        return Err(BAD);
    }
    let bytes = borsh::to_vec(state).map_err(|_| BAD)?;
    let mut data = account.try_borrow_mut_data()?;
    if bytes.len() != data.len() {
        return Err(BAD);
    }
    data.copy_from_slice(&bytes);
    Ok(())
}
fn allocate<'a>(
    payer: &AccountInfo<'a>,
    target: &AccountInfo<'a>,
    sys: &AccountInfo<'a>,
    owner: &Pubkey,
    length: usize,
    seeds: &[&[u8]],
) -> ProgramResult {
    if *sys.key != system_program::ID || !sys.executable || !target.is_writable {
        return Err(BAD);
    }
    if *target.owner != system_program::ID || !target.data_is_empty() {
        return Err(ProgramError::AccountAlreadyInitialized);
    }
    let rent = Rent::get()?.minimum_balance(length);
    let needed = rent.saturating_sub(target.lamports());
    if needed > 0 {
        invoke(
            &system::transfer(payer.key, target.key, needed),
            &[payer.clone(), target.clone(), sys.clone()],
        )?;
    }
    {
        invoke_signed(
            &system::allocate(target.key, length as u64),
            &[target.clone(), sys.clone()],
            &[seeds],
        )?;
        invoke_signed(
            &system::assign(target.key, owner),
            &[target.clone(), sys.clone()],
            &[seeds],
        )
    }
}
fn transfer<'a>(
    from: &AccountInfo<'a>,
    to: &AccountInfo<'a>,
    sys: &AccountInfo<'a>,
    amount: u64,
) -> ProgramResult {
    if amount == 0 {
        return Ok(());
    }
    invoke(
        &system::transfer(from.key, to.key, amount),
        &[from.clone(), to.clone(), sys.clone()],
    )
}
fn pay(from: &AccountInfo, to: &AccountInfo, amount: u64) -> ProgramResult {
    if from.key == to.key || !from.is_writable || !to.is_writable {
        return Err(BAD);
    }
    let remaining = sub(from.lamports(), amount)?;
    if remaining < Rent::get()?.minimum_balance(from.data_len()) {
        return Err(ProgramError::InsufficientFunds);
    }
    let received = add(to.lamports(), amount)?;
    **from.try_borrow_mut_lamports()? = remaining;
    **to.try_borrow_mut_lamports()? = received;
    Ok(())
}
fn token_balance(
    account: &AccountInfo,
    mint: &Pubkey,
    authority: &Pubkey,
) -> Result<u64, ProgramError> {
    if account.executable || *account.owner != spl_token_2022::ID {
        return Err(ProgramError::IncorrectProgramId);
    }
    let state = TokenAccount::unpack(&account.try_borrow_data()?)?;
    if state.mint != *mint
        || state.owner != *authority
        || state.state != AccountState::Initialized
        || state.delegate != COption::None
        || state.close_authority != COption::None
        || state.is_native != COption::None
    {
        return Err(BAD);
    }
    Ok(state.amount)
}

fn quorum(accounts: &[AccountInfo]) -> ProgramResult {
    if accounts.len() != 3
        || MEMBERS
            .iter()
            .filter(|key| accounts.iter().any(|a| a.is_signer && a.key == *key))
            .count()
            < 3
    {
        return Err(ProgramError::MissingRequiredSignature);
    }
    Ok(())
}
fn verify_token(t: &AccountInfo) -> ProgramResult {
    if !t.executable || *t.key != spl_token_2022::ID {
        return Err(ProgramError::IncorrectProgramId);
    }
    Ok(())
}
fn create_token<'a>(
    program: &Pubkey,
    payer: &AccountInfo<'a>,
    account: &AccountInfo<'a>,
    sys: &AccountInfo<'a>,
    mint: &AccountInfo<'a>,
    authority: &Pubkey,
    t: &AccountInfo<'a>,
    holding: bool,
) -> ProgramResult {
    let bump = if holding {
        pda(
            account,
            &[b"holding", mint.key.as_ref(), authority.as_ref()],
            program,
        )?
    } else {
        pda(account, &[b"tokens", mint.key.as_ref()], program)?
    };
    let bb = [bump];
    let user_seeds: &[&[u8]] = &[b"holding", mint.key.as_ref(), authority.as_ref(), &bb];
    let vault_seeds: &[&[u8]] = &[b"tokens", mint.key.as_ref(), &bb];
    allocate(
        payer,
        account,
        sys,
        &spl_token_2022::ID,
        TokenAccount::LEN,
        if holding { user_seeds } else { vault_seeds },
    )?;
    invoke(
        &token::initialize_account3(t.key, account.key, mint.key, authority)?,
        &[account.clone(), mint.clone(), t.clone()],
    )
}

#[cfg(feature = "classic")]
mod market;

const VAULT: Pubkey = solana_program::pubkey!("EzsV5sWuESoEngvLpidMVEGZnH3DWdyU8p4Vpq5PdhFC");
const EXCHANGE: Pubkey = solana_program::pubkey!("G6eSSkKxZmxuxRweMbGnSc77QfyzNmr8ZQyDeELSV2kB");
const ON_CLASSIC: bool = cfg!(feature = "classic");
const LOCAL: Pubkey = if ON_CLASSIC { EXCHANGE } else { VAULT };
const CFG: [u8; 8] = *b"SCSOLC01";
const EVENT: [u8; 8] = *b"SCSOLE01";
const SAFE: [u8; 8] = *b"SCSOLV01";
const STOP_NEW: u8 = 1;
const STOP_SETTLEMENT: u8 = 2;
const STOP_MARKET: u8 = 4;
const PRIVATE: u8 = 8;
// The dedicated trial has a single permanent source PDA in either direction.
// Keep these distinct from the later market limits and nonces.
const TRIAL: u64 = 1_000_000;
#[cfg(any(test, not(feature = "upgrade")))]
const TRIAL_MASK: u8 = PRIVATE | STOP_MARKET;
const INITIAL: u8 = STOP_NEW | STOP_SETTLEMENT | STOP_MARKET | PRIVATE;

#[derive(BorshSerialize, BorshDeserialize, Debug, PartialEq, Eq, Clone)]
struct Event {
    magic: [u8; 8],
    route: Pubkey,
    source_chain: Pubkey,
    destination_chain: Pubkey,
    source_program: Pubkey,
    destination_program: Pubkey,
    source_event: Pubkey,
    sender: Pubkey,
    recipient: Pubkey,
    amount: u64,
    nonce: u64,
    slot: u64,
    epoch: u64,
    direction: u8,
}
#[derive(BorshSerialize, BorshDeserialize, Debug, Clone)]
struct Config {
    magic: [u8; 8],
    creator: Pubkey,
    cap: u64,
    limit: u64,
    daily: u64,
    outstanding: u64,
    day: u64,
    settled: u64,
    flags: u8,
}
#[derive(BorshSerialize, BorshDeserialize)]
struct Custody {
    magic: [u8; 8],
    floor: u64,
}
#[derive(BorshDeserialize, BorshSerialize)]
enum Action {
    Initialize {
        creator: Pubkey,
        cap: u64,
        limit: u64,
        daily: u64,
    },
    Pause {
        flags: u8,
    },
    // Native SOL transfer on Solana, checked burn on Classic.
    Send {
        amount: u64,
        nonce: u64,
        deadline: u64,
    },
    Settle(Event),
    Seed {
        tokens: u64,
        liquidity: u64,
        deadline: u64,
    },
    Buy {
        amount: u64,
        minimum: u64,
        deadline: u64,
    },
    Sell {
        amount: u64,
        minimum: u64,
        deadline: u64,
    },
    #[cfg(feature = "upgrade")]
    Migrate,
    #[cfg(all(feature = "classic", feature = "flex"))]
    Withdraw {
        bps: u64,
        min_native: u64,
        min_tokens: u64,
        deadline: u64,
    },
}

fn valid_user(k: &Pubkey) -> bool {
    *k != Pubkey::default() && k.is_on_curve()
}
fn route() -> Pubkey {
    Pubkey::find_program_address(
        &[
            b"classic-sol-v1",
            SOLANA.as_ref(),
            CLASSIC.as_ref(),
            VAULT.as_ref(),
        ],
        &EXCHANGE,
    )
    .0
}
fn config_key(program: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[b"config", route().as_ref()], program).0
}
fn make_event(
    back: bool,
    user: Pubkey,
    amount: u64,
    nonce: u64,
    slot: u64,
) -> Result<Event, ProgramError> {
    if !valid_user(&user) || amount == 0 || nonce == 0 || slot == 0 {
        return Err(BAD);
    }
    let (source_chain, destination_chain, source_program, destination_program) = if back {
        (CLASSIC, SOLANA, EXCHANGE, VAULT)
    } else {
        (SOLANA, CLASSIC, VAULT, EXCHANGE)
    };
    let source_event = Pubkey::find_program_address(
        &[
            b"event",
            config_key(&source_program).as_ref(),
            user.as_ref(),
            &nonce.to_le_bytes(),
        ],
        &source_program,
    )
    .0;
    Ok(Event {
        magic: EVENT,
        route: route(),
        source_chain,
        destination_chain,
        source_program,
        destination_program,
        source_event,
        sender: user,
        recipient: user,
        amount,
        nonce,
        slot,
        epoch: 1,
        direction: back as u8,
    })
}
fn incoming(e: &Event, recipient: Pubkey) -> ProgramResult {
    if *e != make_event(!ON_CLASSIC, recipient, e.amount, e.nonce, e.slot)? {
        return Err(BAD);
    }
    Ok(())
}
impl Config {
    fn check(&self) -> ProgramResult {
        if self.magic != CFG
            || !valid_user(&self.creator)
            || self.flags > INITIAL
            || self.limit == 0
            || self.limit > self.cap
            || self.limit > self.daily
            || self.outstanding > self.cap
            || self.settled > self.daily
        {
            return Err(BAD);
        }
        Ok(())
    }
    fn active(&self, flag: u8, user: &Pubkey) -> ProgramResult {
        if self.flags & flag != 0 || (self.flags & PRIVATE != 0 && *user != self.creator) {
            return Err(BAD);
        }
        Ok(())
    }
    #[cfg(any(test, not(feature = "upgrade")))]
    fn trial(&self, back: bool, amount: u64, nonce: u64) -> ProgramResult {
        if self.flags & TRIAL_MASK == TRIAL_MASK
            && (amount != TRIAL
                || nonce != if back { 2 } else { 1 }
                || self.outstanding != if back { TRIAL } else { 0 })
        {
            return Err(BAD);
        }
        Ok(())
    }
    // Only a canonical lock or its matching issue may use the opening
    // allowance. No mutation of the stored 2 SOL limit, even transiently.
    fn event_limit(&self, _e: &Event) -> u64 {
        #[cfg(feature = "depth")]
        if self.flags == PRIVATE
            && self.outstanding == 0
            && _e.direction == 0
            && _e.sender == self.creator
            && _e.recipient == self.creator
            && _e.nonce == 3
            && upgrade::migrated(self)
        {
            // Successful locks and claims permanently consume the corresponding
            // nonce-3 PDAs. A seeded pool always retains a positive token reserve.
            return upgrade::OPENING_LIMIT;
        }
        self.limit
    }
    #[cfg(test)]
    fn track(&mut self, amount: u64, increase: bool) -> ProgramResult {
        self.track_limited(amount, increase, self.limit)
    }
    fn track_limited(&mut self, amount: u64, increase: bool, limit: u64) -> ProgramResult {
        if amount == 0 || amount > limit {
            return Err(BAD);
        }
        let next = if increase {
            add(self.outstanding, amount)?
        } else {
            sub(self.outstanding, amount)?
        };
        if next > self.cap {
            return Err(BAD);
        }
        self.outstanding = next;
        Ok(())
    }
    #[cfg(test)]
    fn settle(&mut self, amount: u64, time: i64) -> ProgramResult {
        self.settle_limited(amount, time, self.limit)
    }
    fn settle_limited(&mut self, amount: u64, time: i64, limit: u64) -> ProgramResult {
        let day = u64::try_from(time).map_err(|_| BAD)? / 86400;
        if day < self.day {
            return Err(BAD);
        }
        let next = add(if day == self.day { self.settled } else { 0 }, amount)?;
        if next > self.daily {
            return Err(BAD);
        }
        self.track_limited(amount, ON_CLASSIC, limit)?;
        self.day = day;
        self.settled = next;
        Ok(())
    }
}
fn check_sys(sys: &AccountInfo) -> ProgramResult {
    if *sys.key != system_program::ID || !sys.executable {
        return Err(BAD);
    }
    Ok(())
}
fn covered(balance: u64, floor: u64, outstanding: u64) -> ProgramResult {
    if floor == 0 || balance < add(floor, outstanding)? {
        return Err(ProgramError::InsufficientFunds);
    }
    Ok(())
}
fn custody(safe: &AccountInfo, registry: &AccountInfo, outstanding: u64) -> ProgramResult {
    pda(safe, &[b"vault", registry.key.as_ref()], &VAULT)?;
    let c: Custody = read(safe, &VAULT)?;
    if c.magic != SAFE {
        return Err(BAD);
    }
    covered(
        safe.lamports(),
        c.floor.max(Rent::get()?.minimum_balance(safe.data_len())),
        outstanding,
    )
}
// A holder can burn their own SPL tokens outside this program. That cannot
// create a return event or unlock SOL. Never inflate supply to fill such a gap.
fn supply(mint: &AccountInfo, registry: &AccountInfo, tracked: u64) -> Result<u64, ProgramError> {
    pda(mint, &[b"sol-mint", registry.key.as_ref()], &EXCHANGE)?;
    if mint.executable || *mint.owner != spl_token_2022::ID {
        return Err(BAD);
    }
    let m = Mint::unpack(&mint.try_borrow_data()?)?;
    if m.mint_authority != COption::Some(*registry.key)
        || m.freeze_authority != COption::None
        || m.decimals != 9
        || m.supply > tracked
    {
        return Err(BAD);
    }
    Ok(m.supply)
}
#[cfg(not(feature = "upgrade"))]
#[inline(never)]
fn initialize(accounts: &[AccountInfo], cfg: Config) -> ProgramResult {
    let [payer, registry, asset, sys, rest @ ..] = accounts else {
        return Err(BAD);
    };
    check_sys(sys)?;
    let committee = if ON_CLASSIC {
        rest.get(1..).ok_or(BAD)?
    } else {
        rest
    };
    quorum(committee)?;
    cfg.check()?;
    if cfg.limit < TRIAL
        || MEMBERS.contains(&cfg.creator)
        || cfg.creator == *payer.key
        || MEMBERS.contains(payer.key)
    {
        return Err(BAD);
    }
    let id = route();
    let b = pda(registry, &[b"config", id.as_ref()], &LOCAL)?;
    allocate(
        payer,
        registry,
        sys,
        &LOCAL,
        89,
        &[b"config", id.as_ref(), &[b]],
    )?;
    if ON_CLASSIC {
        let t = rest.first().ok_or(BAD)?;
        verify_token(t)?;
        let mb = pda(asset, &[b"sol-mint", registry.key.as_ref()], &LOCAL)?;
        allocate(
            payer,
            asset,
            sys,
            t.key,
            Mint::LEN,
            &[b"sol-mint", registry.key.as_ref(), &[mb]],
        )?;
        invoke(
            &token::initialize_mint2(t.key, asset.key, registry.key, None, 9)?,
            &[asset.clone(), t.clone()],
        )?;
        supply(asset, registry, 0)?;
    } else {
        let vb = pda(asset, &[b"vault", registry.key.as_ref()], &LOCAL)?;
        allocate(
            payer,
            asset,
            sys,
            &LOCAL,
            16,
            &[b"vault", registry.key.as_ref(), &[vb]],
        )?;
        write(
            asset,
            &Custody {
                magic: SAFE,
                floor: Rent::get()?.minimum_balance(16),
            },
        )?;
        custody(asset, registry, 0)?;
    }
    write(registry, &cfg)
}

#[inline(never)]
fn send(
    accounts: &[AccountInfo],
    mut cfg: Config,
    amount: u64,
    nonce: u64,
    deadline: u64,
) -> ProgramResult {
    let (instructions, accounts) = accounts.split_last().ok_or(BAD)?;
    single_source(instructions)?;
    let [user, registry, asset, event, sys, rest @ ..] = accounts else {
        return Err(BAD);
    };
    cfg.active(STOP_NEW, user.key)?;
    #[cfg(feature = "upgrade")]
    if nonce <= 2 {
        return Err(BAD);
    }
    #[cfg(not(feature = "upgrade"))]
    cfg.trial(ON_CLASSIC, amount, nonce)?;
    check_sys(sys)?;
    let slot = Clock::get()?.slot;
    if deadline < slot || deadline > add(slot, 150)? {
        return Err(BAD);
    }
    let e = make_event(ON_CLASSIC, *user.key, amount, nonce, slot)?;
    let previous = cfg.outstanding;
    cfg.track_limited(amount, !ON_CLASSIC, cfg.event_limit(&e))?;
    let nb = nonce.to_le_bytes();
    let bump = pda(
        event,
        &[b"event", registry.key.as_ref(), user.key.as_ref(), &nb],
        &LOCAL,
    )?;
    allocate(
        user,
        event,
        sys,
        &LOCAL,
        297,
        &[
            b"event",
            registry.key.as_ref(),
            user.key.as_ref(),
            &nb,
            &[bump],
        ],
    )?;
    if ON_CLASSIC {
        let [holding, t] = rest else { return Err(BAD) };
        verify_token(t)?;
        let before = supply(asset, registry, previous)?;
        pda(
            holding,
            &[b"holding", asset.key.as_ref(), user.key.as_ref()],
            &LOCAL,
        )?;
        let held = token_balance(holding, asset.key, user.key)?;
        if held < amount {
            return Err(ProgramError::InsufficientFunds);
        }
        invoke(
            &token::burn_checked(t.key, holding.key, asset.key, user.key, &[], amount, 9)?,
            &[holding.clone(), asset.clone(), user.clone(), t.clone()],
        )?;
        if supply(asset, registry, cfg.outstanding)? != sub(before, amount)?
            || token_balance(holding, asset.key, user.key)? != sub(held, amount)?
        {
            return Err(BAD);
        }
    } else {
        if !rest.is_empty() {
            return Err(BAD);
        }
        custody(asset, registry, previous)?;
        let before = asset.lamports();
        transfer(user, asset, sys, amount)?;
        if asset.lamports() != add(before, amount)? {
            return Err(BAD);
        }
        custody(asset, registry, cfg.outstanding)?;
    }
    write(event, &e)?;
    write(registry, &cfg)
}

// Three distinct pinned transaction signers attest the remote finalized event.
// A local slot never proves the other ledger's finality.
#[inline(never)]
fn settle(accounts: &[AccountInfo], mut cfg: Config, e: &Event) -> ProgramResult {
    let [payer, registry, asset, claim, recipient, sys, rest @ ..] = accounts else {
        return Err(BAD);
    };
    let committee = if ON_CLASSIC {
        rest.get(2..).ok_or(BAD)?
    } else {
        rest
    };
    quorum(committee)?;
    check_sys(sys)?;
    incoming(e, *recipient.key)?;
    cfg.active(STOP_SETTLEMENT, recipient.key)?;
    #[cfg(feature = "upgrade")]
    if e.nonce <= 2 {
        return Err(BAD);
    }
    #[cfg(not(feature = "upgrade"))]
    cfg.trial(!ON_CLASSIC, e.amount, e.nonce)?;
    if payer.key == recipient.key || MEMBERS.contains(payer.key) {
        return Err(BAD);
    }
    if recipient.executable || *recipient.owner != system_program::ID || !recipient.data_is_empty()
    {
        return Err(BAD);
    }
    let previous = cfg.outstanding;
    cfg.settle_limited(e.amount, Clock::get()?.unix_timestamp, cfg.event_limit(e))?;
    let bump = pda(
        claim,
        &[b"claim", registry.key.as_ref(), e.source_event.as_ref()],
        &LOCAL,
    )?;
    // Permanent claim PDA. Its entire payload must match the source on recovery.
    allocate(
        payer,
        claim,
        sys,
        &LOCAL,
        297,
        &[
            b"claim",
            registry.key.as_ref(),
            e.source_event.as_ref(),
            &[bump],
        ],
    )?;
    if ON_CLASSIC {
        let [holding, t, ..] = rest else {
            return Err(BAD);
        };
        verify_token(t)?;
        let before = supply(asset, registry, previous)?;
        pda(
            holding,
            &[b"holding", asset.key.as_ref(), recipient.key.as_ref()],
            &LOCAL,
        )?;
        if *holding.owner == system_program::ID {
            create_token(&LOCAL, payer, holding, sys, asset, recipient.key, t, true)?;
        }
        let held = token_balance(holding, asset.key, recipient.key)?;
        let id = route();
        let cb = pda(registry, &[b"config", id.as_ref()], &LOCAL)?;
        invoke_signed(
            &token::mint_to_checked(
                t.key,
                asset.key,
                holding.key,
                registry.key,
                &[],
                e.amount,
                9,
            )?,
            &[asset.clone(), holding.clone(), registry.clone(), t.clone()],
            &[&[b"config", id.as_ref(), &[cb]]],
        )?;
        if supply(asset, registry, cfg.outstanding)? != add(before, e.amount)?
            || token_balance(holding, asset.key, recipient.key)? != add(held, e.amount)?
        {
            return Err(BAD);
        }
    } else {
        custody(asset, registry, previous)?;
        pay(asset, recipient, e.amount)?;
        custody(asset, registry, cfg.outstanding)?;
    }
    write(claim, e)?;
    write(registry, &cfg)
}
fn direct(height: usize) -> ProgramResult {
    if height != solana_program::instruction::TRANSACTION_LEVEL_STACK_HEIGHT {
        return Err(ProgramError::InvalidInstructionData);
    }
    Ok(())
}
// The instructions sysvar starts with a u16 LE count and ends with the current
// index. Refuse bundled source transactions before rent, custody or burn.
fn single_source(ix: &AccountInfo) -> ProgramResult {
    if *ix.key != solana_sdk_ids::sysvar::instructions::ID
        || ix.is_writable
        || ix.is_signer
        || ix.executable
    {
        return Err(BAD);
    }
    let bytes = ix.try_borrow_data()?;
    if bytes.len() < 6 || bytes[..2] != [1, 0] || bytes[bytes.len() - 2..] != [0, 0] {
        return Err(BAD);
    }
    Ok(())
}
fn process_instruction(program: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    if *program != LOCAL {
        return Err(ProgramError::IncorrectProgramId);
    }
    direct(solana_program::instruction::get_stack_height())?;
    let [user, registry, ..] = accounts else {
        return Err(BAD);
    };
    signer(user)?;
    let action = Action::try_from_slice(data).map_err(|_| ProgramError::InvalidInstructionData)?;
    #[cfg(not(feature = "upgrade"))]
    if let Action::Initialize {
        creator,
        cap,
        limit,
        daily,
    } = action
    {
        return initialize(
            accounts,
            Config {
                magic: CFG,
                creator,
                cap,
                limit,
                daily,
                outstanding: 0,
                day: 0,
                settled: 0,
                flags: INITIAL,
            },
        );
    }
    pda(registry, &[b"config", route().as_ref()], program)?;
    let mut cfg: Config = read(registry, program)?;
    cfg.check()?;
    #[cfg(feature = "upgrade")]
    {
        if let Action::Migrate = action {
            return upgrade::migrate(accounts, cfg);
        }
        if !upgrade::migrated(&cfg) {
            return Err(BAD);
        }
    }
    match action {
        Action::Pause { flags } => {
            quorum(&accounts[2..])?;
            if MEMBERS.contains(user.key) || *user.key == cfg.creator {
                return Err(BAD);
            }
            cfg.flags = flags;
            cfg.check()?;
            write(registry, &cfg)
        }
        Action::Send {
            amount,
            nonce,
            deadline,
        } => send(accounts, cfg, amount, nonce, deadline),
        Action::Settle(e) => settle(accounts, cfg, &e),
        #[cfg(all(feature = "classic", feature = "flex"))]
        Action::Withdraw { .. } => {
            // Pauses control new trading and bridge operations. They do not
            // give the committee custody of the provider's two pool assets.
            if user.key != &cfg.creator {
                return Err(BAD);
            }
            supply(accounts.get(3).ok_or(BAD)?, registry, cfg.outstanding)?;
            market::process(program, accounts, &cfg.creator, action)
        }
        #[cfg(feature = "classic")]
        Action::Seed { .. } | Action::Buy { .. } | Action::Sell { .. } => {
            cfg.active(STOP_MARKET, user.key)?;
            supply(accounts.get(3).ok_or(BAD)?, registry, cfg.outstanding)?;
            market::process(program, accounts, &cfg.creator, action)
        }
        _ => Err(ProgramError::InvalidInstructionData),
    }
}

#[cfg(test)]
mod tests;

#[cfg(feature = "upgrade")]
mod upgrade;

#[cfg(all(test, feature = "upgrade"))]
mod rehearsal;
