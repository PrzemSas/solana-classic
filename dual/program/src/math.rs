// Use exactly the existing direct AMM convention. Fees are rounded up in native units.
pub fn quote(native: u64, tokens: u64, amount: u64, buy: bool) -> Option<(u64, u64, u64)> {
    if native == 0 || tokens == 0 || amount == 0 {
        return None;
    }
    let fee = |n: u64| n / 100 + u64::from(n % 100 != 0);
    let out = |i: u64, x: u64, y: u64| ((i as u128 * y as u128) / (x as u128 + i as u128)) as u64;
    let (received, cost, moved) = if buy {
        let cost = fee(amount);
        let net = amount.checked_sub(cost)?;
        native.checked_add(net)?;
        (out(net, native, tokens), cost, net)
    } else {
        tokens.checked_add(amount)?;
        let gross = out(amount, tokens, native);
        (gross.checked_sub(fee(gross))?, fee(gross), gross)
    };
    (received > 0).then_some((received, cost, moved))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn invariant() {
        for n in [1u64, 99, 100, 123456789, 1000000000000000, u64::MAX / 2] {
            for t in [1u64, 100, 20000000000000, 1000000000000000] {
                for a in [0u64, 1, 2, 100, 10000, 10000000000000, u64::MAX / 2] {
                    if let Some((b, f, d)) = quote(n, t, a, true) {
                        assert_eq!(d + f, a);
                        assert!(b < t);
                        assert!((n + d) as u128 * (t - b) as u128 >= n as u128 * t as u128);
                        if let Some((r, _, _)) = quote(n + d, t - b, b, false) {
                            assert!(r < a);
                        }
                    }
                    if let Some((b, f, d)) = quote(n, t, a, false) {
                        assert_eq!(d, b + f);
                        assert!(d < n);
                        assert!((n - d) as u128 * (t + a) as u128 >= n as u128 * t as u128);
                    }
                }
            }
        }
    }
    #[test]
    fn limits() {
        assert_eq!(quote(1, 1, 1, true), None);
        assert_eq!(quote(u64::MAX, 10, 4, true), None);
        assert_eq!(quote(10000, 10000, 100, true), Some((98, 1, 99)));
        assert_eq!(quote(10000, 10000, 100, false), Some((98, 1, 99)));
    }
}
