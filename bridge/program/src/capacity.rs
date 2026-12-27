//! Only the original SOLC configurations may receive the inbound increase.
//! Inbound locks on Solana and their Classic releases share the larger ceiling.
//! Classic returns and their Solana releases retain the original ceiling.
use super::*;
use solana_program::instruction::TRANSACTION_LEVEL_STACK_HEIGHT;

const ROUTE: Pubkey = solana_program::pubkey!("8nfaLjomTj1YqqN8cx7uuxWZG8bC8mwiqM1DwchFRjRD");
const MINT: Pubkey = solana_program::pubkey!("9Dhqtqn6CbMobNBcEZVDD6MUNJjsxdx4RNrtKWAUSoLC");
const SOLANA: Pubkey = solana_program::pubkey!("5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d");
const CLASSIC: Pubkey = solana_program::pubkey!("DnysGa3U88dFuyTKMS9JzoP1sWRpJATw5GvcBYunrGPd");
const SOURCE: Pubkey = solana_program::pubkey!("ER7JZoX3nuP72N5UUxz9ngnvzBkhgAcBEzY2TJZx89zh");
const TARGET: Pubkey = solana_program::pubkey!("8hdupv9KSkH1kLLeaUGPRMVrANnva9BGHY7RBxU4pPg7");
const SOURCE_AUTH: Pubkey = solana_program::pubkey!("DaiDKYhwws28Yi8gAPKV5pji3SivSa6UXLR51W5NZTXK");
const TARGET_AUTH: Pubkey = solana_program::pubkey!("DGupYKxLtnHNX2FyyXFq9EBgW48JSYfhuCmX8nEyaDRu");
const MEMBERS: [Pubkey; 5] = [
    solana_program::pubkey!("3NYhpidpbCb4pWpsyCGBGG5A4WeMY53dB6p26rTVvxux"),
    solana_program::pubkey!("FQgyPqjAMvjgXeBgottNN3i1D8pL6zi1MVSTs1i9BYvV"),
    solana_program::pubkey!("DLfa2NY5swfT5fhD1Fq4d7Ugo88dv5ASgMmNbM1wvvde"),
    solana_program::pubkey!("AbTT3p32VSr3ei7DW3HG38snFbmMfMHym6YEPPW8CNnK"),
    solana_program::pubkey!("FenLFuwbpAS4gbbQ5J3iAwftdecTtX7fEcakynSEkZo8"),
];

// Quotas use the origin token's six-decimal units on both networks.
const PREVIOUS_TRANSFER: u64 = 1_000_000_000_000;
const PREVIOUS_DAILY: u64 = 10_000_000_000_000;
const INBOUND_TRANSFER: u64 = 20_000_000_000_000;
const INBOUND_DAILY: u64 = 100_000_000_000_000;

fn primary(c: &Config) -> bool {
    c.bridge == ROUTE.to_bytes()
}

fn daily(c: &Config) -> u64 {
    if c.side == NATIVE {
        INBOUND_DAILY
    } else {
        PREVIOUS_DAILY
    }
}

// The bridge already exists. Forbid fresh initialization of SOLC, including
// aliases that re-use either the reserved route or the original mint.
pub(super) fn check_initialize(c: &Config) -> ProgramResult {
    if primary(c) || c.origin_mint == MINT.to_bytes() {
        return Err(BAD);
    }
    Ok(())
}

// The source transfer field now describes outbound locks, whereas its daily
// field still describes inbound redemptions. No unrelated config may have a
// transfer limit greater than its destination daily settlement ceiling.
pub(super) fn check_limits(c: &Config) -> ProgramResult {
    if !primary(c) {
        if c.daily_limit < c.transfer_limit || c.origin_mint == MINT.to_bytes() {
            return Err(BAD);
        }
        return Ok(());
    }
    let (local, remote, other) = match c.side {
        ESCROW => (SOLANA, CLASSIC, TARGET),
        NATIVE => (CLASSIC, SOLANA, SOURCE),
        _ => return Err(BAD),
    };
    let original = c.transfer_limit == PREVIOUS_TRANSFER && c.daily_limit == PREVIOUS_DAILY;
    let migrated = c.transfer_limit == INBOUND_TRANSFER && c.daily_limit == daily(c);
    if !original && !migrated
        || c.local_chain != local.to_bytes()
        || c.remote_chain != remote.to_bytes()
        || c.remote_program != other.to_bytes()
        || c.origin_mint != MINT.to_bytes()
        || c.origin_decimals != 6
        || c.native_decimals != 9
        || c.epoch != 1
        || c.threshold != 3
        || c.committee != MEMBERS.map(|k| k.to_bytes())
        || c.daily_settled > c.daily_limit
        || c.outstanding > u64::MAX / 1_000
    {
        return Err(BAD);
    }
    Ok(())
}

pub(super) fn check_program(c: &Config, program: &Pubkey) -> ProgramResult {
    if primary(c) && *program != if c.side == ESCROW { SOURCE } else { TARGET } {
        return Err(BAD);
    }
    Ok(())
}

// Applied before debiting Classic and independently on incoming Solana proof
// verification and settlement. Other programs on the same binary keep V1.
pub(super) fn check_return(c: &Config, amount: u64) -> ProgramResult {
    if primary(c) && amount > PREVIOUS_TRANSFER {
        return Err(BAD);
    }
    Ok(())
}

// config() has already checked the exact deployment, local PDA and policy.
fn check_original(c: &Config, authority: &Pubkey) -> ProgramResult {
    let admin = if c.side == ESCROW {
        SOURCE_AUTH
    } else {
        TARGET_AUTH
    };
    if !primary(c)
        || *authority != admin
        || !c.new_locks_paused
        || !c.settlement_paused
        || c.transfer_limit != PREVIOUS_TRANSFER
        || c.daily_limit != PREVIOUS_DAILY
    {
        return Err(BAD);
    }
    Ok(())
}

// The canonical instructions sysvar starts with a u16 count and ends with
// the current u16 index. Require a direct transaction with one instruction.
fn standalone(sysvar: &AccountInfo, height: usize) -> ProgramResult {
    if height != TRANSACTION_LEVEL_STACK_HEIGHT
        || *sysvar.key != solana_sdk_ids::sysvar::instructions::ID
        || *sysvar.owner != solana_sdk_ids::sysvar::ID
        || sysvar.is_writable
        || sysvar.is_signer
        || sysvar.executable
    {
        return Err(BAD);
    }
    let data = sysvar.try_borrow_data()?;
    if data.len() < 6 || data[..4] != [1, 0, 4, 0] || data[data.len() - 2..] != [0, 0] {
        return Err(BAD);
    }
    Ok(())
}

// Tag 5 requires the fixed IN20D100 suffix. No quota arguments are accepted.
// The original limits guard against replay. Never reset the day or counters.
#[inline(never)]
pub(super) fn migrate(program: &Pubkey, accounts: &[AccountInfo], height: usize) -> ProgramResult {
    let [authority, registry, executable, data, _, _, _, instructions] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    standalone(instructions, height)?;
    if registry.executable
        || registry.is_signer
        || !registry.is_writable
        || executable.is_writable
        || executable.is_signer
        || data.is_writable
        || data.is_signer
        || data.executable
        || executable.data_len() != 36
        || data.data_len() <= 45
        || accounts[4..7].iter().any(|m| m.is_writable || m.executable)
    {
        return Err(BAD);
    }
    let mut c = config(registry, program)?;
    check_original(&c, authority.key)?;
    pda(data, &[program.as_ref()], &bpf_loader_upgradeable::ID)?;
    upgrade_authority(program, authority, executable, data)?;
    quorum(&c, &accounts[4..7])?;
    c.transfer_limit = INBOUND_TRANSFER;
    c.daily_limit = daily(&c);
    c.validate()?;
    write(registry, &c)
}

#[cfg(test)]
mod tests;
