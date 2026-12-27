// SOLC and the Classic representation of SOL both use nine decimals. All
// arithmetic below is in raw units. A quote never uses actual account balances
// as reserves, since anyone can send extra funds to either account.
pub fn fresh(current_slot: u64, deadline: u64) -> bool {
    current_slot != 0 && matches!(deadline.checked_sub(current_slot), Some(0..=150))
}

pub fn valid_seed(tokens: u64, liquidity: u64) -> bool {
    // Rounding down makes the last unit of each reserve unavailable to buyers.
    tokens >= 2 && liquidity >= 100_000_000
}

pub fn covered(
    native_balance: u64,
    token_balance: u64,
    native_reserve: u64,
    token_reserve: u64,
    rent_floor: u64,
    current_rent: u64,
) -> bool {
    native_reserve > 0
        && token_reserve > 0
        && token_balance >= token_reserve
        && native_balance
            .checked_sub(rent_floor.max(current_rent))
            .is_some_and(|available| available >= native_reserve)
}

#[derive(Debug, PartialEq, Eq)]
pub struct Quote {
    pub received: u64,
    pub fee: u64,
    pub native_after: u64,
    pub tokens_after: u64,
}

// The 1% fee is rounded up in the input asset and stays in the tracked
// reserves. Only the net input earns output. This applies in both directions.
pub fn quote(native: u64, tokens: u64, buy: bool, amount: u64, minimum: u64) -> Option<Quote> {
    if native == 0 || tokens == 0 || amount == 0 || minimum == 0 {
        return None;
    }
    let (x, y) = if buy {
        (native, tokens)
    } else {
        (tokens, native)
    };
    let x_after = x.checked_add(amount)?;
    let fee = amount.div_ceil(100);
    let net = amount.checked_sub(fee)?;
    // The product of two u64 values fits in u128. The output is strictly below y.
    let received = (u128::from(net) * u128::from(y) / u128::from(x.checked_add(net)?)) as u64;
    if received < minimum {
        return None;
    }
    let y_after = y.checked_sub(received)?;
    let (native_after, tokens_after) = if buy {
        (x_after, y_after)
    } else {
        (y_after, x_after)
    };
    Some(Quote {
        received,
        fee,
        native_after,
        tokens_after,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn slot_window_and_seed_limits() {
        assert!(!fresh(0, 1));
        assert!(!fresh(100, 99));
        assert!(fresh(100, 100));
        assert!(fresh(100, 250));
        assert!(!fresh(100, 251));
        assert!(fresh(u64::MAX - 1, u64::MAX));
        assert!(!fresh(u64::MAX, 0));
        assert!(!valid_seed(1, 100_000_000));
        assert!(!valid_seed(2, 99_999_999));
        assert!(valid_seed(2, 100_000_000));
    }

    #[test]
    fn both_reserves_and_the_higher_rent_floor_are_required() {
        assert!(covered(101, 10, 100, 10, 1, 1));
        assert!(!covered(101, 10, 100, 10, 2, 1));
        assert!(!covered(101, 10, 100, 10, 1, 2));
        assert!(!covered(999, 9, 100, 10, 1, 1));
        assert!(!covered(100, 999, 100, 10, 1, 1));
        assert!(!covered(u64::MAX, 10, u64::MAX, 10, 1, 1));
        assert!(!covered(100, 10, 0, 10, 1, 1));
        assert!(!covered(100, 10, 10, 0, 1, 1));
    }

    #[test]
    fn fee_rounds_up_and_is_retained_in_the_input_asset() {
        let buy = quote(10_000, 10_000, true, 100, 98).unwrap();
        assert_eq!(
            buy,
            Quote {
                received: 98,
                fee: 1,
                native_after: 10_100,
                tokens_after: 9_902
            }
        );
        let sell = quote(10_000, 10_000, false, 101, 98).unwrap();
        assert_eq!(
            sell,
            Quote {
                received: 98,
                fee: 2,
                native_after: 9_902,
                tokens_after: 10_101
            }
        );
        assert_eq!(quote(10_000, 10_000, false, 101, 99), None);
        // No truncation to the old six-decimal paired token.
        let dust = quote(1_000_000_000, 2_000_000_000, true, 2, 1).unwrap();
        assert_eq!(dust.received, 1);
    }

    #[test]
    fn zero_dust_unbounded_and_overflowing_trades_fail() {
        for buy in [true, false] {
            assert_eq!(quote(0, 1000, buy, 50, 1), None);
            assert_eq!(quote(1000, 0, buy, 50, 1), None);
            assert_eq!(quote(1000, 1000, buy, 0, 1), None);
            assert_eq!(quote(1000, 1000, buy, 1, 1), None);
            assert_eq!(quote(1000, 1000, buy, 50, 0), None);
            assert_eq!(quote(1000, 1000, buy, u64::MAX, 1), None);
            // Fee retention must also fit, even if x + net would fit.
            assert_eq!(quote(u64::MAX - 99, u64::MAX - 99, buy, 100, 1), None);
        }
    }

    #[test]
    fn constant_product_conservation_and_no_profitable_instant_round_trip() {
        let values = [
            1,
            2,
            99,
            100,
            101,
            10_000,
            1_000_000_001,
            100_000_000_000_000,
            u64::MAX / 2,
            u64::MAX - 1,
            u64::MAX,
        ];
        for x in values {
            for y in values {
                for amount in values {
                    let Some(buy) = quote(x, y, true, amount, 1) else {
                        continue;
                    };
                    let sell = quote(y, x, false, amount, 1).unwrap();
                    assert_eq!(buy.received, sell.received);
                    assert_eq!(buy.native_after, sell.tokens_after);
                    assert_eq!(buy.tokens_after, sell.native_after);
                    assert_eq!(buy.native_after, x + amount);
                    assert_eq!(buy.tokens_after + buy.received, y);
                    assert!(buy.received < y);
                    assert!(
                        u128::from(buy.native_after) * u128::from(buy.tokens_after)
                            >= u128::from(x) * u128::from(y)
                    );
                    if let Some(back) =
                        quote(buy.native_after, buy.tokens_after, false, buy.received, 1)
                    {
                        assert!(back.received < amount);
                    }
                }
            }
        }
    }
}

/// Remove an equal fraction from the two tracked reserves. Rounding favors
/// the residual pool. A full exit keeps the pool account as a tombstone.
#[cfg(feature = "flex")]
pub fn withdrawal(
    native: u64,
    tokens: u64,
    bps: u64,
    min_native: u64,
    min_tokens: u64,
) -> Option<(u64, u64)> {
    if !(1..=10_000).contains(&bps) || min_native == 0 || min_tokens == 0 {
        return None;
    }
    let fraction = |n: u64| (u128::from(n) * u128::from(bps) / 10_000) as u64;
    let n = fraction(native);
    let t = fraction(tokens);
    if n < min_native || t < min_tokens || (bps < 10_000 && !valid_seed(tokens - t, native - n)) {
        return None;
    }
    Some((n, t))
}

#[cfg(all(test, feature = "flex"))]
#[test]
fn proportional_minima_rounding_terminal_and_overflow() {
    let n = 400_000_003;
    let t = 101;
    assert_eq!(
        withdrawal(n, t, 2500, 100_000_000, 25),
        Some((100_000_000, 25))
    );
    assert_eq!(withdrawal(n, t, 2500, 100_000_001, 25), None);
    assert_eq!(withdrawal(n, t, 2500, 100_000_000, 26), None);
    for bps in [0, 10_001, u64::MAX] {
        assert_eq!(withdrawal(n, t, bps, 1, 1), None);
    }
    for (mn, mt) in [(0, 0), (0, 1), (1, 0)] {
        assert_eq!(withdrawal(n, t, 10_000, mn, mt), None);
    }
    assert_eq!(withdrawal(n, t, 1, 1, 1), None);
    assert_eq!(withdrawal(100_000_000, t, 5000, 1, 1), None);
    assert_eq!(withdrawal(n, 2, 5000, 1, 1), None);
    assert_eq!(
        withdrawal(200_000_000, 4, 5000, 1, 1),
        Some((100_000_000, 2))
    );
    assert_eq!(withdrawal(1, 1, 10_000, 1, 1), Some((1, 1)));
    assert_eq!(withdrawal(0, 0, 10_000, 1, 1), None);
    assert_eq!(
        withdrawal(u64::MAX, u64::MAX, 10_000, 1, 1),
        Some((u64::MAX, u64::MAX))
    );
    assert_eq!(
        withdrawal(u64::MAX, u64::MAX, 1, 1, 1),
        Some((u64::MAX / 10000, u64::MAX / 10000))
    );
}
