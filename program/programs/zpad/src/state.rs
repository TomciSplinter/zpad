use anchor_lang::prelude::*;

/// Hard caps. The admin cannot set anything past these, ever.
pub const MAX_LAUNCH_FEE_BPS: u16 = 1_000; // 10% of the raise
pub const MAX_CREATION_FEE_LAMPORTS: u64 = 1_000_000_000; // 1 SOL
pub const MAX_POOL_RESERVE_LAMPORTS: u64 = 1_000_000_000; // 1 SOL
pub const MAX_KEYS: u16 = 1_000;
pub const MIN_DURATION_SECS: i64 = 60;
pub const MAX_DURATION_SECS: i64 = 30 * 24 * 60 * 60;
pub const MAX_GRACE_SECS: i64 = 7 * 24 * 60 * 60;
pub const TOKEN_DECIMALS: u8 = 6;
pub const MAX_NAME_LEN: usize = 32;
pub const MAX_SYMBOL_LEN: usize = 10;
pub const MAX_URI_LEN: usize = 200;

/// Platform settings. Every launch copies these at creation, so changing
/// them never alters a ceremony that is already open.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, InitSpace, Debug, PartialEq)]
pub struct Terms {
    /// Keys per ceremony. One key per wallet.
    pub keys: u16,
    /// Platform cut of the ZEC raised when a ceremony fills.
    pub launch_fee_bps: u16,
    /// Flat SOL fee to open a ceremony.
    pub creation_fee_lamports: u64,
    /// SOL the creator deposits to pay for the liquidity pool's accounts.
    /// Returned in full if the ceremony does not fill; what the pool does
    /// not use is returned when it does.
    pub pool_reserve_lamports: u64,
    /// How long a ceremony stays open.
    pub duration_secs: i64,
    /// If a filled ceremony has no pool within this window (for example the
    /// pool program is paused), key holders can refund in full.
    pub grace_secs: i64,
    /// Total coin supply (base units).
    pub total_supply: u64,
    /// Coins shared equally between the keys; the rest seeds the pool.
    pub sale_supply: u64,
    /// Allowed key price range, in base units of the ZEC token.
    pub min_key_price: u64,
    pub max_key_price: u64,
}

impl Terms {
    pub fn is_valid(&self) -> bool {
        self.keys > 0
            && self.keys <= MAX_KEYS
            && self.launch_fee_bps <= MAX_LAUNCH_FEE_BPS
            && self.creation_fee_lamports <= MAX_CREATION_FEE_LAMPORTS
            && self.pool_reserve_lamports <= MAX_POOL_RESERVE_LAMPORTS
            && self.duration_secs >= MIN_DURATION_SECS
            && self.duration_secs <= MAX_DURATION_SECS
            && self.grace_secs > 0
            && self.grace_secs <= MAX_GRACE_SECS
            && self.sale_supply > 0
            && self.sale_supply < self.total_supply
            && self.sale_supply % self.keys as u64 == 0
            && self.min_key_price > 0
            && self.min_key_price <= self.max_key_price
            // keys * price must fit comfortably in 64 bits
            && self.max_key_price <= u64::MAX / (MAX_KEYS as u64 * 10_000)
    }

    pub fn tokens_per_key(&self) -> u64 {
        self.sale_supply / self.keys as u64
    }
}

#[account]
#[derive(InitSpace)]
pub struct Config {
    pub admin: Pubkey,
    pub fee_recipient: Pubkey,
    /// The ZEC token keys are paid in. Fixed for good at setup.
    pub quote_mint: Pubkey,
    /// Raydium AmmConfig account (fee tier) pools are created under.
    pub amm_config: Pubkey,
    pub paused: bool,
    pub terms: Terms,
    pub bump: u8,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, InitSpace, PartialEq, Eq, Debug)]
pub enum LaunchStatus {
    /// Keys can be taken. Nobody can exit before the deadline.
    Open,
    /// Every key is taken. Anyone can now trigger the launch.
    Filled,
    /// Pool created, its LP tokens burned. Key holders claim their coins.
    Launched,
}

#[account]
#[derive(InitSpace)]
pub struct Launch {
    pub creator: Pubkey,
    pub mint: Pubkey,
    pub quote_mint: Pubkey,
    pub status: LaunchStatus,
    pub terms: Terms,
    /// Price of one key, in base units of the ZEC token.
    pub key_price: u64,
    pub created_at: i64,
    pub deadline: i64,
    pub filled_at: i64,
    pub keys_taken: u16,
    /// Keys whose holder has been refunded or has claimed.
    pub keys_settled: u16,
    /// True once the creator's pool deposit has been paid back or spent.
    pub reserve_returned: bool,
    /// Liquidity pool address, set at launch.
    pub pool: Pubkey,
    pub bump: u8,
    pub escrow_bump: u8,
}

impl Launch {
    /// Refunds open when the ceremony ran out of time, or filled but could
    /// not be launched within the grace window.
    pub fn refund_open(&self, now: i64) -> bool {
        match self.status {
            LaunchStatus::Open => now >= self.deadline,
            LaunchStatus::Filled => now >= self.filled_at.saturating_add(self.terms.grace_secs),
            LaunchStatus::Launched => false,
        }
    }
}

/// One wallet's key in one ceremony. Its address is derived from the launch
/// and the wallet, so a wallet can never hold two.
#[account]
#[derive(InitSpace)]
pub struct Position {
    pub owner: Pubkey,
    pub launch: Pubkey,
    /// Order in which this key was taken, starting at 1.
    pub number: u16,
    pub bump: u8,
}
