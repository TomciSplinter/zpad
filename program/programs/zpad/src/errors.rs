use anchor_lang::prelude::*;

#[error_code]
pub enum PadError {
    #[msg("Only the admin can do this")]
    Unauthorized,
    #[msg("Fee is above the hard cap")]
    FeeTooHigh,
    #[msg("Invalid settings")]
    InvalidParams,
    #[msg("Paused: no new launches or keys; refunds stay open")]
    Paused,
    #[msg("Name, symbol or URI is too long or empty")]
    InvalidMetadata,
    #[msg("Key price is outside the allowed range")]
    InvalidKeyPrice,
    #[msg("The ceremony is not open")]
    NotOpen,
    #[msg("The 24 hours are over")]
    DeadlinePassed,
    #[msg("Every key is taken")]
    NoKeysLeft,
    #[msg("Refunds open only if the ceremony does not fill in time")]
    RefundClosed,
    #[msg("The ceremony has not filled")]
    NotFilled,
    #[msg("The coin has not launched yet")]
    NotLaunched,
    #[msg("Pool account does not match the configured pool program")]
    InvalidPoolAccount,
    #[msg("The pool deposit was already returned")]
    ReserveReturned,
    #[msg("Math overflow")]
    MathOverflow,
}
