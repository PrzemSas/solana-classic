#![allow(unexpected_cfgs)]
// Independent paired markets. The original Classic launchpad and the SOLC reserve
// are never mint authorities or vaults for the bridged asset.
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
#[allow(dead_code)]
#[path = "../../../bridge/program/src/state.rs"]
mod state;
use state::{Event, EVENT_MAGIC, LOCK, RETURN};
solana_program::entrypoint!(process_instruction);
const BAD: ProgramError = ProgramError::InvalidAccountData;
const ORIGIN: Pubkey = solana_program::pubkey!("ER7JZoX3nuP72N5UUxz9ngnvzBkhgAcBEzY2TJZx89zh");
const SOLANA: Pubkey = solana_program::pubkey!("5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d");
const CLASSIC: Pubkey = solana_program::pubkey!("DnysGa3U88dFuyTKMS9JzoP1sWRpJATw5GvcBYunrGPd");
const SOLC: Pubkey = solana_program::pubkey!("9Dhqtqn6CbMobNBcEZVDD6MUNJjsxdx4RNrtKWAUSoLC");
const MEMBERS: [Pubkey; 5] = [
    solana_program::pubkey!("3NYhpidpbCb4pWpsyCGBGG5A4WeMY53dB6p26rTVvxux"),
    solana_program::pubkey!("FQgyPqjAMvjgXeBgottNN3i1D8pL6zi1MVSTs1i9BYvV"),
    solana_program::pubkey!("DLfa2NY5swfT5fhD1Fq4d7Ugo88dv5ASgMmNbM1wvvde"),
    solana_program::pubkey!("AbTT3p32VSr3ei7DW3HG38snFbmMfMHym6YEPPW8CNnK"),
    solana_program::pubkey!("FenLFuwbpAS4gbbQ5J3iAwftdecTtX7fEcakynSEkZo8"),
];
const SUPPLY: u64 = 1_000_000_000_000_000;
const POOL_MAGIC: [u8; 8] = *b"SCPOL001";
#[derive(BorshSerialize, BorshDeserialize)]
pub struct Pool {
    pub magic: [u8; 8],
    pub mint: Pubkey,
    pub creator: Pubkey,
    pub name: [u8; 32],
    pub symbol: [u8; 10],
    pub art: u8,
    pub created_at: i64,
    pub native_reserve: u64,
    pub token_reserve: u64,
    pub volume: u64,
    pub trades: u64,
}

#[derive(BorshSerialize, BorshDeserialize)]
struct Asset {
    magic: [u8; 8],
    origin: Pubkey,
    creator: Pubkey,
    name: [u8; 32],
    symbol: [u8; 10],
    image: [u8; 32],
    paused: bool,
}
#[derive(BorshDeserialize)]
enum Action {
    Register {
        origin: Pubkey,
        creator: Pubkey,
        name: [u8; 32],
        symbol: [u8; 10],
        image: [u8; 32],
    },
    Seed {
        tokens: u64,
        liquidity: u64,
        deadline: i64,
    },
    Buy {
        amount: u64,
        minimum: u64,
        deadline: i64,
    },
    Sell {
        amount: u64,
        minimum: u64,
        deadline: i64,
    },
    Issue(Event),
    Return {
        amount: u64,
        nonce: u64,
    },
    Pause(bool),
}
fn add(a: u64, b: u64) -> Result<u64, ProgramError> {
    a.checked_add(b).ok_or(ProgramError::ArithmeticOverflow)
}
fn sub(a: u64, b: u64) -> Result<u64, ProgramError> {
    a.checked_sub(b).ok_or(ProgramError::InsufficientFunds)
}
fn signer(user: &AccountInfo) -> ProgramResult {
    if !user.is_signer {
        return Err(ProgramError::MissingRequiredSignature);
    }
    if *user.owner != system_program::ID || !user.data_is_empty() || !user.is_writable {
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
    if seeds.is_empty() {
        invoke(
            &system::allocate(target.key, length as u64),
            &[target.clone(), sys.clone()],
        )?;
        invoke(
            &system::assign(target.key, owner),
            &[target.clone(), sys.clone()],
        )
    } else {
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
    if *account.owner != spl_token_2022::ID {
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
    if MEMBERS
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
fn domain(program: &Pubkey, origin: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[b"asset-v1", origin.as_ref()], program).0
}
fn config(program: &Pubkey, id: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[b"config", id.as_ref()], program).0
}
fn asset(
    program: &Pubkey,
    registry: &AccountInfo,
    mint: &AccountInfo,
) -> Result<(Asset, Pubkey, u8), ProgramError> {
    let a: Asset = read(registry, program)?;
    let route = domain(program, &a.origin);
    let bump = pda(registry, &[b"config", route.as_ref()], program)?;
    pda(mint, &[b"wrapped", a.origin.as_ref()], program)?;
    if a.magic != *b"SCASSET1" || *mint.owner != spl_token_2022::ID {
        return Err(BAD);
    }
    let m = Mint::unpack(&mint.try_borrow_data()?)?;
    if m.mint_authority != COption::Some(*registry.key)
        || m.freeze_authority != COption::None
        || m.decimals != 6
        || m.supply > SUPPLY
    {
        return Err(BAD);
    }
    Ok((a, route, bump))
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
fn validate_lock(e: &Event, program: &Pubkey, route: &Pubkey, user: &Pubkey) -> ProgramResult {
    if e.magic != EVENT_MAGIC
        || e.bridge != route.to_bytes()
        || e.source_chain != SOLANA.to_bytes()
        || e.destination_chain != CLASSIC.to_bytes()
        || e.source_program != ORIGIN.to_bytes()
        || e.destination_program != program.to_bytes()
        || e.sender != user.to_bytes()
        || e.recipient != e.sender
        || e.epoch != 1
        || e.slot == 0
        || e.direction != LOCK
        || !user.is_on_curve()
        || *user == Pubkey::default()
        || e.origin_amount == 0
        || e.origin_amount > SUPPLY
    {
        return Err(BAD);
    }
    let expected = Pubkey::find_program_address(
        &[
            b"event",
            config(&ORIGIN, route).as_ref(),
            &e.sender,
            &e.nonce.to_le_bytes(),
        ],
        &ORIGIN,
    )
    .0;
    if expected.to_bytes() != e.source_event {
        return Err(ProgramError::InvalidSeeds);
    }
    Ok(())
}
fn process_instruction(program: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let action = Action::try_from_slice(data).map_err(|_| ProgramError::InvalidInstructionData)?;
    let user = accounts.first().ok_or(BAD)?;
    signer(user)?;
    match action {
        Action::Register {
            origin,
            creator,
            name,
            symbol,
            image,
        } => {
            let [_, registry, mint, t, sys, committee @ ..] = accounts else {
                return Err(BAD);
            };
            quorum(committee)?;
            verify_token(t)?;
            if origin == SOLC
                || origin == Pubkey::default()
                || !origin.is_on_curve()
                || creator == Pubkey::default()
                || !creator.is_on_curve()
                || image == [0; 32]
            {
                return Err(BAD);
            }
            let title = std::str::from_utf8(&name)
                .map_err(|_| BAD)?
                .trim_end_matches('\0');
            let label = std::str::from_utf8(&symbol)
                .map_err(|_| BAD)?
                .trim_end_matches('\0');
            if title.trim().is_empty()
                || title.chars().any(char::is_control)
                || label.is_empty()
                || !label
                    .bytes()
                    .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit())
            {
                return Err(BAD);
            }
            let route = domain(program, &origin);
            let bump = pda(registry, &[b"config", route.as_ref()], program)?;
            let mb = pda(mint, &[b"wrapped", origin.as_ref()], program)?;
            let a = Asset {
                magic: *b"SCASSET1",
                origin,
                creator,
                name,
                symbol,
                image,
                paused: true,
            };
            allocate(
                user,
                registry,
                sys,
                program,
                147,
                &[b"config", route.as_ref(), &[bump]],
            )?;
            allocate(
                user,
                mint,
                sys,
                &spl_token_2022::ID,
                Mint::LEN,
                &[b"wrapped", origin.as_ref(), &[mb]],
            )?;
            invoke(
                &token::initialize_mint2(t.key, mint.key, registry.key, None, 6)?,
                &[mint.clone(), t.clone()],
            )?;
            write(registry, &a)
        }
        Action::Pause(flag) => {
            let [_, registry, mint, committee @ ..] = accounts else {
                return Err(BAD);
            };
            quorum(committee)?;
            let (mut a, _, _) = asset(program, registry, mint)?;
            a.paused = flag;
            write(registry, &a)
        }
        Action::Issue(e) => {
            let [_, registry, mint, receipt, recipient, holding, t, sys, committee @ ..] = accounts
            else {
                return Err(BAD);
            };
            verify_token(t)?;
            quorum(committee)?;
            let (a, route, bump) = asset(program, registry, mint)?;
            if a.paused
                || add(
                    Mint::unpack(&mint.try_borrow_data()?)?.supply,
                    e.origin_amount,
                )? > SUPPLY
            {
                return Err(BAD);
            }
            validate_lock(&e, program, &route, recipient.key)?;
            let cb = pda(
                receipt,
                &[b"claim", registry.key.as_ref(), &e.source_event],
                program,
            )?;
            allocate(
                user,
                receipt,
                sys,
                program,
                32,
                &[b"claim", registry.key.as_ref(), &e.source_event, &[cb]],
            )?;
            write(receipt, &e.source_event)?;
            pda(
                holding,
                &[b"holding", mint.key.as_ref(), recipient.key.as_ref()],
                program,
            )?;
            if *holding.owner == system_program::ID {
                create_token(program, user, holding, sys, mint, recipient.key, t, true)?;
            }
            let before = token_balance(holding, mint.key, recipient.key)?;
            invoke_signed(
                &token::mint_to_checked(
                    t.key,
                    mint.key,
                    holding.key,
                    registry.key,
                    &[],
                    e.origin_amount,
                    6,
                )?,
                &[mint.clone(), holding.clone(), registry.clone(), t.clone()],
                &[&[b"config", route.as_ref(), &[bump]]],
            )?;
            if token_balance(holding, mint.key, recipient.key)? != add(before, e.origin_amount)? {
                return Err(BAD);
            }
            Ok(())
        }
        Action::Return { amount, nonce } => {
            let [_, registry, mint, receipt, holding, t, sys] = accounts else {
                return Err(BAD);
            };
            verify_token(t)?;
            let (a, route, _) = asset(program, registry, mint)?;
            if a.paused || amount == 0 || amount > SUPPLY || !user.key.is_on_curve() {
                return Err(BAD);
            }
            pda(
                holding,
                &[b"holding", mint.key.as_ref(), user.key.as_ref()],
                program,
            )?;
            if token_balance(holding, mint.key, user.key)? < amount {
                return Err(BAD);
            }
            let bump = pda(
                receipt,
                &[
                    b"event",
                    registry.key.as_ref(),
                    user.key.as_ref(),
                    &nonce.to_le_bytes(),
                ],
                program,
            )?;
            let e = Event {
                magic: EVENT_MAGIC,
                bridge: route.to_bytes(),
                source_chain: CLASSIC.to_bytes(),
                destination_chain: SOLANA.to_bytes(),
                source_program: program.to_bytes(),
                destination_program: ORIGIN.to_bytes(),
                source_event: receipt.key.to_bytes(),
                sender: user.key.to_bytes(),
                recipient: user.key.to_bytes(),
                origin_amount: amount,
                nonce,
                slot: Clock::get()?.slot,
                epoch: 1,
                direction: RETURN,
            };
            allocate(
                user,
                receipt,
                sys,
                program,
                297,
                &[
                    b"event",
                    registry.key.as_ref(),
                    user.key.as_ref(),
                    &nonce.to_le_bytes(),
                    &[bump],
                ],
            )?;
            invoke(
                &token::burn_checked(t.key, holding.key, mint.key, user.key, &[], amount, 6)?,
                &[holding.clone(), mint.clone(), user.clone(), t.clone()],
            )?;
            write(receipt, &e)
        }
        Action::Seed {
            tokens,
            liquidity,
            deadline,
        } => {
            let [_, registry, pool, mint, vault, holding, t, sys] = accounts else {
                return Err(BAD);
            };
            verify_token(t)?;
            let (a, _, _) = asset(program, registry, mint)?;
            let now = Clock::get()?.unix_timestamp;
            if a.paused
                || a.creator != *user.key
                || tokens == 0
                || tokens > SUPPLY
                || liquidity < 100_000_000
                || deadline < now
                || deadline > now + 120
            {
                return Err(BAD);
            }
            let bump = pda(pool, &[b"pool", mint.key.as_ref()], program)?;
            pda(
                holding,
                &[b"holding", mint.key.as_ref(), user.key.as_ref()],
                program,
            )?;
            if token_balance(holding, mint.key, user.key)? < tokens {
                return Err(ProgramError::InsufficientFunds);
            }
            allocate(
                user,
                pool,
                sys,
                program,
                155,
                &[b"pool", mint.key.as_ref(), &[bump]],
            )?;
            create_token(program, user, vault, sys, mint, pool.key, t, false)?;
            invoke(
                &token::transfer_checked(
                    t.key,
                    holding.key,
                    mint.key,
                    vault.key,
                    user.key,
                    &[],
                    tokens,
                    6,
                )?,
                &[
                    holding.clone(),
                    mint.clone(),
                    vault.clone(),
                    user.clone(),
                    t.clone(),
                ],
            )?;
            if token_balance(vault, mint.key, pool.key)? != tokens {
                return Err(BAD);
            }
            transfer(user, pool, sys, liquidity)?;
            let position = Pool {
                magic: POOL_MAGIC,
                mint: *mint.key,
                creator: *user.key,
                name: a.name,
                symbol: a.symbol,
                art: 0,
                created_at: now,
                native_reserve: liquidity,
                token_reserve: tokens,
                volume: 0,
                trades: 0,
            };
            write(pool, &position)
        }
        Action::Buy {
            amount,
            minimum,
            deadline,
        }
        | Action::Sell {
            amount,
            minimum,
            deadline,
        } => {
            let [_, registry, pool, vault, holding, mint, t, sys, treasury] = accounts else {
                return Err(BAD);
            };
            let buying = matches!(action, Action::Buy { .. });
            let now = Clock::get()?.unix_timestamp;
            if amount == 0
                || minimum == 0
                || now > deadline
                || deadline > now + 120
                || *treasury.key
                    != solana_program::pubkey!("DGupYKxLtnHNX2FyyXFq9EBgW48JSYfhuCmX8nEyaDRu")
            {
                return Err(BAD);
            }
            verify_token(t)?;
            let (a, _, _) = asset(program, registry, mint)?;
            if a.paused {
                return Err(BAD);
            }
            let mut p: Pool = read(pool, program)?;
            let bump = pda(pool, &[b"pool", mint.key.as_ref()], program)?;
            if p.magic != POOL_MAGIC
                || p.mint != *mint.key
                || p.creator != a.creator
                || p.token_reserve == 0
                || p.native_reserve == 0
            {
                return Err(BAD);
            }
            pda(vault, &[b"tokens", mint.key.as_ref()], program)?;
            pda(
                holding,
                &[b"holding", mint.key.as_ref(), user.key.as_ref()],
                program,
            )?;
            if *holding.owner == system_program::ID && buying {
                create_token(program, user, holding, sys, mint, user.key, t, true)?;
            }
            token_balance(holding, mint.key, user.key)?;
            let before = token_balance(vault, mint.key, pool.key)?;
            let floor = Rent::get()?.minimum_balance(pool.data_len());
            if before < p.token_reserve || pool.lamports() < add(p.native_reserve, floor)? {
                return Err(BAD);
            }
            let (received, fee, delta) =
                math::quote(p.native_reserve, p.token_reserve, amount, buying).ok_or(BAD)?;
            if received < minimum {
                return Err(ProgramError::Custom(1));
            }
            if buying {
                transfer(user, pool, sys, delta)?;
                transfer(user, treasury, sys, fee)?;
                invoke_signed(
                    &token::transfer_checked(
                        t.key,
                        vault.key,
                        mint.key,
                        holding.key,
                        pool.key,
                        &[],
                        received,
                        6,
                    )?,
                    &[
                        vault.clone(),
                        mint.clone(),
                        holding.clone(),
                        pool.clone(),
                        t.clone(),
                    ],
                    &[&[b"pool", mint.key.as_ref(), &[bump]]],
                )?;
                p.native_reserve = add(p.native_reserve, delta)?;
                p.token_reserve = sub(p.token_reserve, received)?;
            } else {
                invoke(
                    &token::transfer_checked(
                        t.key,
                        holding.key,
                        mint.key,
                        vault.key,
                        user.key,
                        &[],
                        amount,
                        6,
                    )?,
                    &[
                        holding.clone(),
                        mint.clone(),
                        vault.clone(),
                        user.clone(),
                        t.clone(),
                    ],
                )?;
                pay(pool, user, received)?;
                pay(pool, treasury, fee)?;
                p.native_reserve = sub(p.native_reserve, delta)?;
                p.token_reserve = add(p.token_reserve, amount)?;
            }
            if token_balance(vault, mint.key, pool.key)? < p.token_reserve
                || pool.lamports() < add(p.native_reserve, floor)?
            {
                return Err(BAD);
            }
            p.volume = add(p.volume, if buying { amount } else { delta })?;
            p.trades = add(p.trades, 1)?;
            solana_program::msg!(
                "CLASSIC_TRADE {} {} {} {} {} 0",
                mint.key,
                if buying { "buy" } else { "sell" },
                p.native_reserve,
                p.token_reserve,
                delta
            );
            write(pool, &p)
        }
    }
}
mod math;
