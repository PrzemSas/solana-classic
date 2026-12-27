//! Adapted from the MIT-licensed reconstructed pricing sources recorded in
//! launchpad/upstream/provenance.json. Copyright (c) 2026 pump.fun contributors.
//! Native SOLC custody, graduation and locker accounting are Classic additions.
use solana_program::program_error::ProgramError;

pub fn ceil_div(numerator: u128, denominator: u128) -> Result<u128, ProgramError> {
    numerator.checked_add(denominator)
        .and_then(|sum| sum.checked_sub(1))
        .and_then(|adjusted| adjusted.checked_div(denominator))
        .ok_or(ProgramError::ArithmeticOverflow)
}
pub fn output(amount: u64, reserve_in: u64, reserve_out: u64) -> Result<u64, ProgramError> {
    let numerator = u128::from(amount).checked_mul(u128::from(reserve_out)).ok_or(ProgramError::ArithmeticOverflow)?;
    let denominator = u128::from(reserve_in).checked_add(u128::from(amount)).ok_or(ProgramError::ArithmeticOverflow)?;
    u64::try_from(numerator.checked_div(denominator).ok_or(ProgramError::ArithmeticOverflow)?).map_err(|_| ProgramError::ArithmeticOverflow)
}
pub fn input_for_output(amount_out: u64, reserve_in: u64, reserve_out: u64) -> Result<u64, ProgramError> {
    let remaining = reserve_out.checked_sub(amount_out).ok_or(ProgramError::InsufficientFunds)?;
    let numerator = u128::from(reserve_in) * u128::from(amount_out);
    u64::try_from(ceil_div(numerator, u128::from(remaining))?).map_err(|_| ProgramError::ArithmeticOverflow)
}
pub fn fee(amount: u64, basis_points: u64) -> Result<u64, ProgramError> {
    u64::try_from(ceil_div(u128::from(amount) * u128::from(basis_points), 10_000)?).map_err(|_| ProgramError::ArithmeticOverflow)
}
