//! Classic SOLC / backed SOL. Only the flex build permits a creator withdrawal.
use super::*;

#[path = "math.rs"]
mod math;

#[cfg(not(feature = "flex"))]
const MAGIC: [u8; 8] = *b"SCSOLAM1";
#[cfg(feature = "flex")]
const MAGIC: [u8; 8] = *b"SCSOLAM2";
const POOL_LEN: usize = 8 + 32 + 32 + 5 * 8;

#[derive(BorshSerialize, BorshDeserialize)]
struct Pool {
    magic: [u8; 8],
    mint: Pubkey,
    creator: Pubkey,
    created_slot: u64,
    rent_floor: u64,
    native_reserve: u64,
    token_reserve: u64,
    trades: u64,
}

impl Pool {
    fn check(
        &self,
        mint: &Pubkey,
        creator: &Pubkey,
        slot: u64,
        native_balance: u64,
        token_balance: u64,
        rent: u64,
    ) -> ProgramResult {
        if self.magic != MAGIC
            || self.mint != *mint
            || self.creator != *creator
            || self.created_slot == 0
            || self.created_slot > slot
            || !math::covered(
                native_balance,
                token_balance,
                self.native_reserve,
                self.token_reserve,
                self.rent_floor,
                rent,
            )
        {
            return Err(BAD);
        }
        Ok(())
    }
}

// Dispatch checks the signer, configuration, applicable pause policy and mint.
// Each operation uses eight accounts. Outbound tokens may require a new holding.
pub(super) fn process(
    program: &Pubkey,
    accounts: &[AccountInfo],
    creator: &Pubkey,
    action: Action,
) -> ProgramResult {
    let [user, _, pool, mint, vault, holding, t, sys] = accounts else {
        return Err(BAD);
    };
    verify_token(t)?;
    if *sys.key != system_program::ID
        || !sys.executable
        || !pool.is_writable
        || !vault.is_writable
        || !holding.is_writable
    {
        return Err(BAD);
    }
    let deadline = match &action {
        Action::Seed { deadline, .. }
        | Action::Buy { deadline, .. }
        | Action::Sell { deadline, .. } => *deadline,
        #[cfg(feature = "flex")]
        Action::Withdraw { deadline, .. } => *deadline,
        _ => return Err(ProgramError::InvalidInstructionData),
    };
    let slot = Clock::get()?.slot;
    if !math::fresh(slot, deadline) {
        return Err(ProgramError::InvalidInstructionData);
    }
    let bump = pda(pool, &[b"pool", mint.key.as_ref()], program)?;
    pda(vault, &[b"tokens", mint.key.as_ref()], program)?;
    pda(
        holding,
        &[b"holding", mint.key.as_ref(), user.key.as_ref()],
        program,
    )?;
    let pool_seeds: &[&[u8]] = &[b"pool", mint.key.as_ref(), &[bump]];
    let rent = Rent::get()?.minimum_balance(POOL_LEN);
    let buy = matches!(action, Action::Buy { .. });
    let native_in = buy || matches!(action, Action::Seed { .. });

    #[cfg(feature = "flex")]
    let withdrawing = matches!(action, Action::Withdraw { .. });
    #[cfg(not(feature = "flex"))]
    let withdrawing = false;
    let token_out = buy || withdrawing;

    // Only credit reserve changes after both exact transfers succeed.
    let (state, native_delta, token_delta, fee) = match action {
        Action::Seed {
            tokens, liquidity, ..
        } => {
            if user.key != creator || !math::valid_seed(tokens, liquidity) {
                return Err(BAD);
            }
            // allocate rejects a second seed. A prefunded PDA can contribute
            // to rent, but never to the creator's approved opening reserves.
            allocate(user, pool, sys, program, POOL_LEN, pool_seeds)?;
            create_token(program, user, vault, sys, mint, pool.key, t, false)?;
            let state = Pool {
                magic: MAGIC,
                mint: *mint.key,
                creator: *creator,
                created_slot: slot,
                rent_floor: rent,
                native_reserve: liquidity,
                token_reserve: tokens,
                trades: 0,
            };
            (state, liquidity, tokens, 0)
        }
        #[cfg(feature = "flex")]
        Action::Withdraw {
            bps,
            min_native,
            min_tokens,
            ..
        } => {
            if user.key != creator {
                return Err(BAD);
            }
            let mut state: Pool = read(pool, program)?;
            state.check(
                mint.key,
                creator,
                slot,
                pool.lamports(),
                token_balance(vault, mint.key, pool.key)?,
                rent,
            )?;
            let (n, t) = math::withdrawal(
                state.native_reserve,
                state.token_reserve,
                bps,
                min_native,
                min_tokens,
            )
            .ok_or(ProgramError::InvalidInstructionData)?;
            state.native_reserve = sub(state.native_reserve, n)?;
            state.token_reserve = sub(state.token_reserve, t)?;
            (state, n, t, 0)
        }
        Action::Buy {
            amount, minimum, ..
        }
        | Action::Sell {
            amount, minimum, ..
        } => {
            let mut state: Pool = read(pool, program)?;
            state.check(
                mint.key,
                creator,
                slot,
                pool.lamports(),
                token_balance(vault, mint.key, pool.key)?,
                rent,
            )?;
            let q = math::quote(
                state.native_reserve,
                state.token_reserve,
                buy,
                amount,
                minimum,
            )
            .ok_or(ProgramError::InvalidInstructionData)?;
            state.native_reserve = q.native_after;
            state.token_reserve = q.tokens_after;
            state.trades = add(state.trades, 1)?;
            if buy {
                (state, amount, q.received, q.fee)
            } else {
                (state, q.received, amount, q.fee)
            }
        }
        _ => return Err(ProgramError::InvalidInstructionData),
    };

    if token_out && *holding.owner == system_program::ID {
        create_token(program, user, holding, sys, mint, user.key, t, true)?;
    }
    let native_before = pool.lamports();
    let vault_before = token_balance(vault, mint.key, pool.key)?;
    let holding_before = token_balance(holding, mint.key, user.key)?;
    let expected_native = if native_in {
        add(native_before, native_delta)?
    } else {
        sub(native_before, native_delta)?
    };
    let (from, to, authority, expected_vault, expected_holding) = if token_out {
        (
            vault,
            holding,
            pool,
            sub(vault_before, token_delta)?,
            add(holding_before, token_delta)?,
        )
    } else {
        (
            holding,
            vault,
            user,
            add(vault_before, token_delta)?,
            sub(holding_before, token_delta)?,
        )
    };
    let ix = token::transfer_checked(
        t.key,
        from.key,
        mint.key,
        to.key,
        authority.key,
        &[],
        token_delta,
        9,
    )?;
    let infos = [
        from.clone(),
        mint.clone(),
        to.clone(),
        authority.clone(),
        t.clone(),
    ];
    if native_in {
        transfer(user, pool, sys, native_delta)?;
    }
    if token_out {
        invoke_signed(&ix, &infos, &[pool_seeds])?;
    } else {
        invoke(&ix, &infos)?;
    }
    if !native_in {
        pay(pool, user, native_delta)?;
    }
    let vault_after = token_balance(vault, mint.key, pool.key)?;
    if vault_after != expected_vault
        || token_balance(holding, mint.key, user.key)? != expected_holding
        || pool.lamports() != expected_native
    {
        return Err(BAD);
    }
    if withdrawing && state.native_reserve == 0 {
        // The live state check above proved the pool identity and coverage.
        // Retain both accounts, rent floors and untracked donations. Subsequent
        // trades and exits require two positive reserves. Seed requires vacancy.
        if state.token_reserve != 0 || pool.lamports() < state.rent_floor.max(rent) {
            return Err(BAD);
        }
    } else {
        state.check(mint.key, creator, slot, pool.lamports(), vault_after, rent)?;
    }
    write(pool, &state)?;
    // Separate log format so legacy six-decimal trades remain isolated.
    solana_program::msg!(
        "SOL_PAIR_V1 {} {} {} {} {} {}",
        if withdrawing {
            "withdraw"
        } else if buy {
            "buy"
        } else if native_in {
            "seed"
        } else {
            "sell"
        },
        native_delta,
        token_delta,
        fee,
        state.native_reserve,
        state.token_reserve
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pool_layout_is_fixed_and_bound_to_mint_creator_slot_and_reserves() {
        let mint = Pubkey::new_from_array([1; 32]);
        let creator = Pubkey::new_from_array([2; 32]);
        let mut p = Pool {
            magic: MAGIC,
            mint,
            creator,
            created_slot: 10,
            rent_floor: 5,
            native_reserve: 100_000_000,
            token_reserve: 20,
            trades: 0,
        };
        let mut bytes = borsh::to_vec(&p).unwrap();
        assert_eq!(bytes.len(), POOL_LEN);
        assert_eq!(&bytes[72..80], &10u64.to_le_bytes());
        assert!(Pool::try_from_slice(&bytes[..POOL_LEN - 1]).is_err());
        bytes.push(0);
        assert!(Pool::try_from_slice(&bytes).is_err());
        assert!(p.check(&mint, &creator, 10, 100_000_005, 20, 5).is_ok());
        assert!(p.check(&creator, &creator, 10, 100_000_005, 20, 5).is_err());
        assert!(p.check(&mint, &mint, 10, 100_000_005, 20, 5).is_err());
        assert!(p.check(&mint, &creator, 9, 100_000_005, 20, 5).is_err());
        assert!(p.check(&mint, &creator, 10, 100_000_004, 20, 5).is_err());
        assert!(p.check(&mint, &creator, 10, 100_000_005, 19, 5).is_err());
        p.magic = *b"SCPOL001";
        assert!(p.check(&mint, &creator, 10, 100_000_005, 20, 5).is_err());
    }
}
