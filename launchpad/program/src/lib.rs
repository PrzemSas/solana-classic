use borsh::{BorshDeserialize, BorshSerialize};
use solana_program::{account_info::{next_account_info, AccountInfo}, entrypoint::ProgramResult,
    program::{invoke, invoke_signed}, program_error::ProgramError, program_option::COption,
    program_pack::Pack, pubkey::Pubkey, rent::Rent, clock::Clock, sysvar::Sysvar};
use solana_sdk_ids::{system_program, bpf_loader_upgradeable};
use solana_loader_v3_interface::state::UpgradeableLoaderState;
use solana_system_interface::instruction as system;
use spl_token_2022::{instruction as token, state::{Account as TokenAccount, AccountState, Mint}};
pub mod curve_math;

#[cfg(not(feature = "no-entrypoint"))]
solana_program::entrypoint!(process_instruction);

pub const CONFIG_MAGIC: [u8; 8] = *b"SCPAD001";
pub const POOL_MAGIC: [u8; 8] = *b"SCPOL001";
pub const LOCK_MAGIC: [u8; 8] = *b"SCLOK001";
pub const SCALE: u128 = 1_000_000_000_000_000_000;
pub const SUPPLY: u64 = 1_000_000_000_000_000;
pub const LAUNCH_FEE: u64 = 100_000_000;
pub const MIN_LIQUIDITY: u64 = 100_000_000;
pub const LOCK_SECONDS: i64 = 7 * 24 * 60 * 60;
pub const TRADE_BPS: u64 = 100;
pub const VIRTUAL_NATIVE: u64 = 30_000_000_000;
pub const VIRTUAL_TOKENS: u64 = 73_000_000_000_000;
pub const GRADUATION_TOKENS: u64 = 200_000_000_000_000;
const BAD: ProgramError = ProgramError::InvalidAccountData;

#[derive(BorshSerialize, BorshDeserialize, Debug, Clone)]
pub struct Config {
    pub magic: [u8; 8],
    pub treasury: Pubkey,
    pub total_locked: u64,
    pub reward_index: u128,
    pub total_fees: u64,
    pub locker_fees: u64,
    pub rewards_paid: u64,
    pub launches: u64,
    pub volume: u64,
}

#[derive(BorshSerialize, BorshDeserialize, Debug, Clone)]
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

#[derive(BorshSerialize, BorshDeserialize, Debug, Clone)]
pub struct Position {
    pub magic: [u8; 8],
    pub owner: Pubkey,
    pub amount: u64,
    pub unlock_at: i64,
    pub reward_index: u128,
    pub accrued: u64,
    pub remainder: u128,
    pub claimed: u64,
}

#[derive(BorshSerialize, BorshDeserialize, Debug, Clone)]
pub struct Metadata {
    pub magic: [u8; 8],
    pub mint: Pubkey,
    pub image: [u8; 32],
    pub description: String,
    pub website: String,
    pub twitter: String,
    pub telegram: String,
}

#[derive(BorshSerialize, BorshDeserialize)]
pub enum Instruction {
    Initialize,
    Launch { name: [u8; 32], symbol: [u8; 10], art: u8, liquidity: u64 },
    Buy { amount: u64, minimum_out: u64, deadline: i64 },
    Sell { amount: u64, minimum_out: u64, deadline: i64 },
    Lock { amount: u64 },
    Claim,
    Unlock,
    LaunchCurve { name: [u8; 32], symbol: [u8; 10], art: u8 },
    SetMetadata { image: [u8; 32], description: String, website: String, twitter: String, telegram: String },
    LaunchPricedCurve { name: [u8; 32], symbol: [u8; 10], art: u8, virtual_native: u64 },
    UpdateMigrationTarget { market_cap: u64, expires_at: i64 },
}

fn add(a: u64, b: u64) -> Result<u64, ProgramError> { a.checked_add(b).ok_or(ProgramError::ArithmeticOverflow) }
fn sub(a: u64, b: u64) -> Result<u64, ProgramError> { a.checked_sub(b).ok_or(ProgramError::InsufficientFunds) }
fn signer(user: &AccountInfo) -> ProgramResult {
    if !user.is_signer { return Err(ProgramError::MissingRequiredSignature); }
    if *user.owner != system_program::ID || !user.data_is_empty() || !user.is_writable { return Err(BAD); }
    Ok(())
}
fn pda(account: &AccountInfo, seeds: &[&[u8]], program: &Pubkey) -> Result<u8, ProgramError> {
    let (key, bump) = Pubkey::find_program_address(seeds, program);
    if *account.key != key { return Err(ProgramError::InvalidSeeds); }
    Ok(bump)
}
fn read<T: BorshDeserialize>(account: &AccountInfo, program: &Pubkey) -> Result<T, ProgramError> {
    if account.owner != program || account.executable { return Err(ProgramError::IllegalOwner); }
    T::try_from_slice(&account.try_borrow_data()?).map_err(|_| BAD)
}
fn write<T: BorshSerialize>(account: &AccountInfo, state: &T) -> ProgramResult {
    if !account.is_writable { return Err(BAD); }
    let bytes = borsh::to_vec(state).map_err(|_| BAD)?;
    let mut data = account.try_borrow_mut_data()?;
    if bytes.len() != data.len() { return Err(BAD); }
    data.copy_from_slice(&bytes);
    Ok(())
}
fn read_pool(account: &AccountInfo, program: &Pubkey) -> Result<Pool, ProgramError> {
    if account.owner != program || account.executable { return Err(ProgramError::IllegalOwner); }
    let data = account.try_borrow_data()?;
    if data.len() != 155 && data.len() != 163 { return Err(BAD); }
    Pool::try_from_slice(&data[..155]).map_err(|_| BAD)
}
fn virtual_native(account: &AccountInfo) -> Result<u64, ProgramError> {
    let data = account.try_borrow_data()?;
    if data.len() == 163 {
        Ok(u64::from_le_bytes(data[155..163].try_into().map_err(|_| BAD)?))
    } else { Ok(VIRTUAL_NATIVE) }
}
fn write_pool(account: &AccountInfo, pool: &Pool) -> ProgramResult {
    if !account.is_writable { return Err(BAD); }
    account.try_borrow_mut_data()?[..155].copy_from_slice(&borsh::to_vec(pool).map_err(|_| BAD)?);
    Ok(())
}
fn configuration(account: &AccountInfo, program: &Pubkey) -> Result<Config, ProgramError> {
    pda(account, &[b"config"], program)?;
    let c: Config = read(account, program)?;
    if c.magic != CONFIG_MAGIC { return Err(BAD); }
    Ok(c)
}
fn allocate<'a>(payer: &AccountInfo<'a>, target: &AccountInfo<'a>, sys: &AccountInfo<'a>, owner: &Pubkey, length: usize, seeds: &[&[u8]]) -> ProgramResult {
    if *sys.key != system_program::ID || !sys.executable || !target.is_writable { return Err(BAD); }
    if *target.owner != system_program::ID || !target.data_is_empty() { return Err(ProgramError::AccountAlreadyInitialized); }
    let rent = Rent::get()?.minimum_balance(length);
    let needed = rent.saturating_sub(target.lamports());
    if needed > 0 { invoke(&system::transfer(payer.key, target.key, needed), &[payer.clone(), target.clone(), sys.clone()])?; }
    if seeds.is_empty() {
        invoke(&system::allocate(target.key, length as u64), &[target.clone(), sys.clone()])?;
        invoke(&system::assign(target.key, owner), &[target.clone(), sys.clone()])
    } else {
        invoke_signed(&system::allocate(target.key, length as u64), &[target.clone(), sys.clone()], &[seeds])?;
        invoke_signed(&system::assign(target.key, owner), &[target.clone(), sys.clone()], &[seeds])
    }
}
fn transfer<'a>(from: &AccountInfo<'a>, to: &AccountInfo<'a>, sys: &AccountInfo<'a>, amount: u64) -> ProgramResult {
    if amount == 0 { return Ok(()); }
    invoke(&system::transfer(from.key, to.key, amount), &[from.clone(), to.clone(), sys.clone()])
}
fn pay(from: &AccountInfo, to: &AccountInfo, amount: u64) -> ProgramResult {
    if from.key == to.key || !from.is_writable || !to.is_writable { return Err(BAD); }
    let remaining = sub(from.lamports(), amount)?;
    if remaining < Rent::get()?.minimum_balance(from.data_len()) { return Err(ProgramError::InsufficientFunds); }
    let received = add(to.lamports(), amount)?;
    **from.try_borrow_mut_lamports()? = remaining;
    **to.try_borrow_mut_lamports()? = received;
    Ok(())
}
fn token_balance(account: &AccountInfo, mint: &Pubkey, authority: &Pubkey) -> Result<u64, ProgramError> {
    if *account.owner != spl_token_2022::ID { return Err(ProgramError::IncorrectProgramId); }
    let state = TokenAccount::unpack(&account.try_borrow_data()?)?;
    if state.mint != *mint || state.owner != *authority || state.state != AccountState::Initialized
        || state.delegate != COption::None || state.close_authority != COption::None || state.is_native != COption::None { return Err(BAD); }
    Ok(state.amount)
}
fn reward(c: &mut Config, fee: u64) -> Result<(u64, u64), ProgramError> {
    let lockers = if c.total_locked > 0 { fee / 2 } else { 0 };
    c.total_fees = add(c.total_fees, fee)?;
    c.locker_fees = add(c.locker_fees, lockers)?;
    if lockers > 0 {
        c.reward_index = c.reward_index.checked_add(u128::from(lockers) * SCALE / u128::from(c.total_locked)).ok_or(ProgramError::ArithmeticOverflow)?;
    }
    Ok((lockers, fee - lockers))
}
fn solvent(account: &AccountInfo, c: &Config) -> ProgramResult {
    let required = add(Rent::get()?.minimum_balance(account.data_len()), add(c.total_locked, sub(c.locker_fees, c.rewards_paid)?)?)?;
    if account.lamports() < required { return Err(ProgramError::InsufficientFunds); }
    Ok(())
}
pub fn trade_fee(amount: u64) -> Result<u64, ProgramError> {
    curve_math::fee(amount, TRADE_BPS)
}
pub fn output(amount: u64, reserve_in: u64, reserve_out: u64) -> Result<u64, ProgramError> {
    if amount == 0 || reserve_in == 0 || reserve_out == 0 { return Err(BAD); }
    curve_math::output(amount, reserve_in, reserve_out)
}
pub struct TradeQuote { pub fee: u64, pub received: u64, pub native_amount: u64 }
pub fn quote(pool: &Pool, amount: u64, buying: bool) -> Result<TradeQuote, ProgramError> {
    quote_with_virtual(pool, amount, buying, VIRTUAL_NATIVE)
}
pub fn quote_with_virtual(pool: &Pool, amount: u64, buying: bool, virtual_native: u64) -> Result<TradeQuote, ProgramError> {
    quote_with_target(pool, amount, buying, virtual_native, GRADUATION_TOKENS)
}
pub fn quote_with_target(pool: &Pool, amount: u64, buying: bool, virtual_native: u64, remaining: u64) -> Result<TradeQuote, ProgramError> {
    let curve = pool.art & 128 != 0;
    let native = add(pool.native_reserve, if curve { virtual_native } else { 0 })?;
    let tokens = add(pool.token_reserve, if curve { VIRTUAL_TOKENS } else { 0 })?;
    if buying {
        let mut net = if curve { u64::try_from(u128::from(amount) * 10_000 / (10_000 + u128::from(TRADE_BPS))).map_err(|_| BAD)? } else { sub(amount, trade_fee(amount)?)? };
        let mut received = output(net, native, tokens)?;
        if curve && received > sub(pool.token_reserve, remaining)? {
            received = sub(pool.token_reserve, remaining)?;
            net = curve_math::input_for_output(received, native, tokens)?;
        }
        let fee = if curve { trade_fee(net)? } else { trade_fee(amount)? };
        if received == 0 || add(net, fee)? > amount { return Err(BAD); }
        Ok(TradeQuote { fee, received, native_amount: net })
    } else {
        let gross = output(amount, tokens, native)?;
        if gross > pool.native_reserve { return Err(ProgramError::InsufficientFunds); }
        let fee = trade_fee(gross)?;
        Ok(TradeQuote { fee, received: sub(gross, fee)?, native_amount: gross })
    }
}
pub fn migration_remaining(pool: &Pool, virtual_native: u64, market_cap: u64) -> Result<u64, ProgramError> {
    if market_cap == 0 { return Err(BAD); }
    let native = u128::from(add(pool.native_reserve, virtual_native)?);
    let tokens = u128::from(add(pool.token_reserve, VIRTUAL_TOKENS)?);
    let product = native.checked_mul(tokens).ok_or(BAD)?;
    let cap = u128::from(market_cap);
    let mut low = u128::from(VIRTUAL_TOKENS) + 1;
    let mut high = tokens;
    while low < high {
        let mid = low + (high - low) / 2;
        let marginal_cap = curve_math::ceil_div(curve_math::ceil_div(product, mid)?.checked_mul(u128::from(SUPPLY)).ok_or(BAD)?, mid)?;
        if marginal_cap <= cap { high = mid; }
        else { low = mid + 1; }
    }
    Ok(u64::try_from(low.saturating_sub(u128::from(VIRTUAL_TOKENS))).map_err(|_| BAD)?.max(1).min(pool.token_reserve))
}

fn settle(c: &Config, position: &mut Position) -> ProgramResult {
    let delta = c.reward_index.checked_sub(position.reward_index).ok_or(BAD)?;
    let scaled = u128::from(position.amount).checked_mul(delta).and_then(|v| v.checked_add(position.remainder)).ok_or(ProgramError::ArithmeticOverflow)?;
    position.accrued = add(position.accrued, u64::try_from(scaled / SCALE).map_err(|_| BAD)?)?;
    position.remainder = scaled % SCALE;
    position.reward_index = c.reward_index;
    Ok(())
}

pub fn process_instruction(program: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let instruction = Instruction::try_from_slice(data).map_err(|_| ProgramError::InvalidInstructionData)?;
    let curve_launch = matches!(instruction, Instruction::LaunchCurve { .. } | Instruction::LaunchPricedCurve { .. });
    let mut launch_virtual = None;
    let instruction = match instruction {
        Instruction::LaunchCurve { name, symbol, art } => {
            if art > 3 { return Err(BAD); }
            Instruction::Launch { name, symbol, art: art | 128, liquidity: 0 }
        }
        Instruction::LaunchPricedCurve { name, symbol, art, virtual_native } => {
            if art > 3 || virtual_native == 0 || virtual_native > 1_000_000_000_000_000_000 { return Err(BAD); }
            launch_virtual = Some(virtual_native);
            Instruction::Launch { name, symbol, art: art | 128, liquidity: 0 }
        }
        other => other,
    };
    let mut iter = accounts.iter();
    let user = next_account_info(&mut iter)?;
    let config_account = next_account_info(&mut iter)?;
    signer(user)?;
    if matches!(instruction, Instruction::Initialize) {
        let sys = next_account_info(&mut iter)?;
        let executable = next_account_info(&mut iter)?;
        let program_data = next_account_info(&mut iter)?;
        if executable.key != program || !executable.executable || *executable.owner != bpf_loader_upgradeable::ID || *program_data.owner != bpf_loader_upgradeable::ID { return Err(BAD); }
        let loader: UpgradeableLoaderState = bincode::deserialize(&executable.try_borrow_data()?).map_err(|_| BAD)?;
        let authority: UpgradeableLoaderState = bincode::deserialize(&program_data.try_borrow_data()?).map_err(|_| BAD)?;
        match (loader, authority) {
            (UpgradeableLoaderState::Program { programdata_address }, UpgradeableLoaderState::ProgramData { upgrade_authority_address: Some(key), .. })
                if programdata_address == *program_data.key && key == *user.key => (),
            _ => return Err(ProgramError::MissingRequiredSignature),
        }
        let c = Config { magic: CONFIG_MAGIC, treasury: *user.key, total_locked: 0, reward_index: 0, total_fees: 0, locker_fees: 0, rewards_paid: 0, launches: 0, volume: 0 };
        let bump = pda(config_account, &[b"config"], program)?;
        allocate(user, config_account, sys, program, borsh::to_vec(&c).map_err(|_| BAD)?.len(), &[b"config", &[bump]])?;
        return write(config_account, &c);
    }
    let mut c = configuration(config_account, program)?;
    match instruction {
        Instruction::Initialize => Err(BAD),
        Instruction::UpdateMigrationTarget { market_cap, expires_at } => {
            if *user.key != c.treasury || market_cap == 0 || expires_at <= Clock::get()?.unix_timestamp || expires_at > Clock::get()?.unix_timestamp + 600 { return Err(BAD); }
            let target = next_account_info(&mut iter)?;
            let sys = next_account_info(&mut iter)?;
            let bump = pda(target, &[b"migration-target"], program)?;
            if *target.owner == system_program::ID {
                allocate(user, target, sys, program, 24, &[b"migration-target", &[bump]])?;
            }
            if target.owner != program || target.data_len() != 24 { return Err(BAD); }
            let mut data = target.try_borrow_mut_data()?;
            data[..8].copy_from_slice(b"SCTGT001");
            data[8..16].copy_from_slice(&market_cap.to_le_bytes());
            data[16..24].copy_from_slice(&expires_at.to_le_bytes());
            solana_program::msg!("CLASSIC_MIGRATION_TARGET {} {}", market_cap, expires_at);
            Ok(())
        }
        Instruction::SetMetadata { image, description, website, twitter, telegram } => {
            let pool_account = next_account_info(&mut iter)?;
            let metadata_account = next_account_info(&mut iter)?;
            let sys = next_account_info(&mut iter)?;
            let pool = read_pool(pool_account, program)?;
            pda(pool_account, &[b"pool", pool.mint.as_ref()], program)?;
            if pool.magic != POOL_MAGIC || pool.creator != *user.key || image == [0; 32]
                || description.len() > 280 || description.contains('\0') { return Err(BAD); }
            for link in [&website, &twitter, &telegram] {
                if link.len() > 96 || (!link.is_empty() && !link.starts_with("https://")) || link.chars().any(char::is_control) { return Err(BAD); }
            }
            let metadata = Metadata { magic: *b"SCMET001", mint: pool.mint, image, description, website, twitter, telegram };
            let bump = pda(metadata_account, &[b"metadata", pool.mint.as_ref()], program)?;
            allocate(user, metadata_account, sys, program, borsh::to_vec(&metadata).map_err(|_| BAD)?.len(), &[b"metadata", pool.mint.as_ref(), &[bump]])?;
            write(metadata_account, &metadata)
        }
        Instruction::Launch { name, symbol, art, liquidity } => {
            let pool_account = next_account_info(&mut iter)?;
            let mint = next_account_info(&mut iter)?;
            let vault = next_account_info(&mut iter)?;
            let token_program = next_account_info(&mut iter)?;
            let sys = next_account_info(&mut iter)?;
            let treasury = next_account_info(&mut iter)?;
            if (!curve_launch && (art > 3 || liquidity < MIN_LIQUIDITY)) || !mint.is_signer || *treasury.key != c.treasury
                || *token_program.key != spl_token_2022::ID || !token_program.executable { return Err(BAD); }
            let name_text = std::str::from_utf8(&name).map_err(|_| BAD)?.trim_end_matches('\0');
            let symbol_text = std::str::from_utf8(&symbol).map_err(|_| BAD)?.trim_end_matches('\0');
            if name_text.trim().is_empty() || name_text.chars().any(char::is_control) || symbol_text.is_empty() || !symbol_text.bytes().all(|b| b.is_ascii_alphanumeric()) { return Err(BAD); }
            let bump = pda(pool_account, &[b"pool", mint.key.as_ref()], program)?;
            let pool = Pool { magic: POOL_MAGIC, mint: *mint.key, creator: *user.key, name, symbol, art, created_at: Clock::get()?.unix_timestamp, native_reserve: liquidity, token_reserve: SUPPLY, volume: 0, trades: 0 };
            allocate(user, pool_account, sys, program, 155 + if launch_virtual.is_some() { 8 } else { 0 }, &[b"pool", mint.key.as_ref(), &[bump]])?;
            allocate(user, mint, sys, &spl_token_2022::ID, Mint::LEN, &[])?;
            invoke(&token::initialize_mint2(&spl_token_2022::ID, mint.key, pool_account.key, None, 6)?, &[mint.clone(), token_program.clone()])?;
            let vault_bump = pda(vault, &[b"tokens", mint.key.as_ref()], program)?;
            allocate(user, vault, sys, &spl_token_2022::ID, TokenAccount::LEN, &[b"tokens", mint.key.as_ref(), &[vault_bump]])?;
            invoke(&token::initialize_account3(&spl_token_2022::ID, vault.key, mint.key, pool_account.key)?, &[vault.clone(), mint.clone(), token_program.clone()])?;
            let seeds: &[&[u8]] = &[b"pool", mint.key.as_ref(), &[bump]];
            invoke_signed(&token::mint_to_checked(&spl_token_2022::ID, mint.key, vault.key, pool_account.key, &[], SUPPLY, 6)?, &[mint.clone(), vault.clone(), pool_account.clone(), token_program.clone()], &[seeds])?;
            invoke_signed(&token::set_authority(&spl_token_2022::ID, mint.key, None, token::AuthorityType::MintTokens, pool_account.key, &[])?, &[mint.clone(), pool_account.clone(), token_program.clone()], &[seeds])?;
            transfer(user, pool_account, sys, liquidity)?;
            let (locker_fee, treasury_fee) = reward(&mut c, LAUNCH_FEE)?;
            transfer(user, config_account, sys, locker_fee)?;
            transfer(user, treasury, sys, treasury_fee)?;
            c.launches = add(c.launches, 1)?;
            write_pool(pool_account, &pool)?;
            if let Some(value) = launch_virtual {
                pool_account.try_borrow_mut_data()?[155..163].copy_from_slice(&value.to_le_bytes());
            }
            write(config_account, &c)?;
            solvent(config_account, &c)
        }
        Instruction::Buy { amount, minimum_out, deadline } | Instruction::Sell { amount, minimum_out, deadline } => {
            if Clock::get()?.unix_timestamp > deadline || minimum_out == 0 { return Err(BAD); }
            let buying = matches!(instruction, Instruction::Buy { .. });
            let pool_account = next_account_info(&mut iter)?;
            let vault = next_account_info(&mut iter)?;
            let holding = next_account_info(&mut iter)?;
            let mint = next_account_info(&mut iter)?;
            let token_program = next_account_info(&mut iter)?;
            let sys = next_account_info(&mut iter)?;
            let treasury = next_account_info(&mut iter)?;
            if *treasury.key != c.treasury || *token_program.key != spl_token_2022::ID || !token_program.executable { return Err(BAD); }
            let mut pool = read_pool(pool_account, program)?;
            let bump = pda(pool_account, &[b"pool", mint.key.as_ref()], program)?;
            if pool.magic != POOL_MAGIC || pool.mint != *mint.key { return Err(BAD); }
            pda(vault, &[b"tokens", mint.key.as_ref()], program)?;
            let vault_balance = token_balance(vault, mint.key, pool_account.key)?;
            if vault_balance < pool.token_reserve || pool_account.lamports() < add(pool.native_reserve, Rent::get()?.minimum_balance(pool_account.data_len()))? { return Err(BAD); }
            let holding_bump = pda(holding, &[b"holding", mint.key.as_ref(), user.key.as_ref()], program)?;
            if *holding.owner == system_program::ID && buying {
                allocate(user, holding, sys, &spl_token_2022::ID, TokenAccount::LEN, &[b"holding", mint.key.as_ref(), user.key.as_ref(), &[holding_bump]])?;
                invoke(&token::initialize_account3(&spl_token_2022::ID, holding.key, mint.key, user.key)?, &[holding.clone(), mint.clone(), token_program.clone()])?;
            }
            let held = token_balance(holding, mint.key, user.key)?;
            if !buying && amount > held { return Err(ProgramError::InsufficientFunds); }
            let target = next_account_info(&mut iter)?;
            pda(target, &[b"migration-target"], program)?;
            let data = target.try_borrow_data()?;
            let remaining = if *target.owner == system_program::ID && data.is_empty() {
                GRADUATION_TOKENS
            } else {
                if target.owner != program || data.len() != 24 || &data[..8] != b"SCTGT001" { return Err(BAD); }
                let cap = u64::from_le_bytes(data[8..16].try_into().map_err(|_| BAD)?);
                let expires = i64::from_le_bytes(data[16..24].try_into().map_err(|_| BAD)?);
                if buying && pool.art & 128 != 0 && Clock::get()?.unix_timestamp > expires { return Err(ProgramError::Custom(4)); }
                migration_remaining(&pool, virtual_native(pool_account)?, cap)?
            };
            drop(data);
            // A target lowered below the current price graduates at the current reserves.
            if pool.art & 128 != 0 && remaining == pool.token_reserve && pool.native_reserve > 0 {
                pool.art = (pool.art & 3) | 64;
            }
            let TradeQuote { fee, received, native_amount } = quote_with_target(&pool, amount, buying, virtual_native(pool_account)?, remaining)?;
            if received < minimum_out || received == 0 { return Err(ProgramError::Custom(1)); }
            let (locker_fee, treasury_fee) = reward(&mut c, fee)?;
            if buying {
                transfer(user, pool_account, sys, native_amount)?;
                transfer(user, config_account, sys, locker_fee)?;
                transfer(user, treasury, sys, treasury_fee)?;
                let seeds: &[&[u8]] = &[b"pool", mint.key.as_ref(), &[bump]];
                invoke_signed(&token::transfer_checked(&spl_token_2022::ID, vault.key, mint.key, holding.key, pool_account.key, &[], received, 6)?, &[vault.clone(), mint.clone(), holding.clone(), pool_account.clone(), token_program.clone()], &[seeds])?;
                pool.native_reserve = add(pool.native_reserve, native_amount)?;
                pool.token_reserve = sub(pool.token_reserve, received)?;
            } else {
                invoke(&token::transfer_checked(&spl_token_2022::ID, holding.key, mint.key, vault.key, user.key, &[], amount, 6)?, &[holding.clone(), mint.clone(), vault.clone(), user.clone(), token_program.clone()])?;
                pay(pool_account, user, received)?;
                pay(pool_account, config_account, locker_fee)?;
                pay(pool_account, treasury, treasury_fee)?;
                pool.native_reserve = sub(pool.native_reserve, native_amount)?;
                pool.token_reserve = add(pool.token_reserve, amount)?;
            }
            if pool.art & 128 != 0 && pool.token_reserve <= remaining { pool.art = (pool.art & 3) | 64; }
            pool.volume = add(pool.volume, if buying { add(native_amount, fee)? } else { native_amount })?;
            pool.trades = add(pool.trades, 1)?;
            c.volume = add(c.volume, if buying { add(native_amount, fee)? } else { native_amount })?;
            solana_program::msg!("CLASSIC_TRADE {} {} {} {} {} {}", pool.mint, if buying { "buy" } else { "sell" }, pool.native_reserve, pool.token_reserve, native_amount, pool.art);
            write_pool(pool_account, &pool)?;
            write(config_account, &c)?;
            solvent(config_account, &c)
        }
        Instruction::LaunchCurve { .. } | Instruction::LaunchPricedCurve { .. } => Err(BAD),
        Instruction::Lock { .. } | Instruction::Claim | Instruction::Unlock => {
            let position_account = next_account_info(&mut iter)?;
            let sys = next_account_info(&mut iter)?;
            let bump = pda(position_account, &[b"lock", user.key.as_ref()], program)?;
            let mut position = if *position_account.owner == system_program::ID && matches!(instruction, Instruction::Lock { .. }) {
                let p = Position { magic: LOCK_MAGIC, owner: *user.key, amount: 0, unlock_at: 0, reward_index: c.reward_index, accrued: 0, remainder: 0, claimed: 0 };
                allocate(user, position_account, sys, program, borsh::to_vec(&p).map_err(|_| BAD)?.len(), &[b"lock", user.key.as_ref(), &[bump]])?;
                p
            } else { read::<Position>(position_account, program)? };
            if position.magic != LOCK_MAGIC || position.owner != *user.key { return Err(BAD); }
            settle(&c, &mut position)?;
            match instruction {
                Instruction::Lock { amount } => {
                    if amount == 0 { return Err(BAD); }
                    transfer(user, config_account, sys, amount)?;
                    position.amount = add(position.amount, amount)?;
                    position.unlock_at = Clock::get()?.unix_timestamp.checked_add(LOCK_SECONDS).ok_or(BAD)?;
                    c.total_locked = add(c.total_locked, amount)?;
                }
                Instruction::Claim => {
                    if position.accrued == 0 { return Err(ProgramError::Custom(2)); }
                    pay(config_account, user, position.accrued)?;
                    c.rewards_paid = add(c.rewards_paid, position.accrued)?;
                    position.claimed = add(position.claimed, position.accrued)?;
                    position.accrued = 0;
                }
                Instruction::Unlock => {
                    if Clock::get()?.unix_timestamp < position.unlock_at || position.amount == 0 { return Err(ProgramError::Custom(3)); }
                    pay(config_account, user, position.amount)?;
                    c.total_locked = sub(c.total_locked, position.amount)?;
                    position.amount = 0;
                }
                _ => return Err(BAD),
            }
            write(position_account, &position)?;
            write(config_account, &c)?;
            solvent(config_account, &c)
        }
    }
}
